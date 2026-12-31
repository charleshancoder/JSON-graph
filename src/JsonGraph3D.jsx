import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GraphToolbar from "./GraphToolbar.jsx";
import {
  findMatchingGraphNodeIds,
  getExpandableArrayIds,
} from "./jsonGraph.js";
import {
  DEFAULT_CAMERA,
  computeCameraBasis,
  computeNodeAnchor3D,
  computeNodeSlab,
  easeOutCubic,
  fitCameraToBounds,
  interpolateCamera,
  layoutJsonGraph3D,
  orbitCamera,
  panCamera,
  projectPoint3D,
  zoomCamera,
} from "./jsonGraph3D.js";

const TRANSITION_MS = 320;
const EDGE_SAMPLES = 18;
const RING_SEGMENTS = 56;
const MIN_SCALE = 0.24;
const MAX_SCALE = 1.12;
const COMPACT_SCALE_THRESHOLD = 0.48;

function HighlightedText({ text, query }) {
  if (!query) return text;

  const term = query.toLowerCase();
  const haystack = text.toLowerCase();
  const parts = [];
  let cursor = 0;
  let matchIndex = haystack.indexOf(term, cursor);

  if (matchIndex === -1) return text;

  while (matchIndex !== -1) {
    if (matchIndex > cursor) {
      parts.push(text.slice(cursor, matchIndex));
    }
    const end = matchIndex + term.length;
    parts.push(
      <mark className="graph-match" key={matchIndex}>
        {text.slice(matchIndex, end)}
      </mark>,
    );
    cursor = end;
    matchIndex = haystack.indexOf(term, cursor);
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return parts;
}

function ZoomInIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

function ZoomOutIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M3.25 8h9.5" />
    </svg>
  );
}

function FitViewIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function OrbitIcon({ active }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="8" cy="8" rx="5.75" ry="2.6" />
      <path d="M8 2.25v1.6M8 12.15v1.6" />
      {active ? (
        <path d="M6.75 6.4v3.2M9.25 6.4v3.2" strokeWidth="1.6" />
      ) : (
        <path d="M7.1 6.1l2.8 1.9-2.8 1.9z" fill="currentColor" stroke="none" />
      )}
    </svg>
  );
}

function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function evalCubicBezier3D(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const mt3 = mt2 * mt;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: mt3 * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t3 * p3.x,
    y: mt3 * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t3 * p3.y,
    z: mt3 * p0.z + 3 * mt2 * t * p1.z + 3 * mt * t2 * p2.z + t3 * p3.z,
  };
}

function drawFloorGrid(ctx, layout, camera, viewport, basis) {
  const extent = Math.max(1200, Math.ceil(layout.bounds.radius / 240) * 240 + 480);
  const step = extent > 2400 ? 360 : 240;
  const y = layout.floorY;

  ctx.save();
  ctx.lineWidth = 1;

  for (let coord = -extent; coord <= extent; coord += step) {
    const isAxis = coord === 0;
    const distRatio = Math.abs(coord) / extent;
    const alpha = isAxis ? 0.55 : Math.max(0.08, 0.34 * (1 - distRatio * 0.72));

    // Line parallel to Z
    const pA = projectPoint3D({ x: coord, y, z: -extent }, camera, viewport, basis);
    const pB = projectPoint3D({ x: coord, y, z: extent }, camera, viewport, basis);
    if (pA.visible && pB.visible) {
      ctx.strokeStyle = isAxis
        ? `rgba(176, 174, 162, ${alpha})`
        : `rgba(202, 200, 190, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
    }

    // Line parallel to X
    const pC = projectPoint3D({ x: -extent, y, z: coord }, camera, viewport, basis);
    const pD = projectPoint3D({ x: extent, y, z: coord }, camera, viewport, basis);
    if (pC.visible && pD.visible) {
      ctx.strokeStyle = isAxis
        ? `rgba(176, 174, 162, ${alpha})`
        : `rgba(202, 200, 190, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(pC.x, pC.y);
      ctx.lineTo(pD.x, pD.y);
      ctx.stroke();
    }
  }

  // Subtle concentric depth rings for each populated tier
  ctx.setLineDash([4, 5]);
  for (const level of layout.levels) {
    if (level.depth === 0 || level.radius <= 0) continue;
    ctx.strokeStyle = "rgba(170, 168, 156, 0.36)";
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= RING_SEGMENTS; i += 1) {
      const angle = (i / RING_SEGMENTS) * Math.PI * 2;
      const pt = projectPoint3D(
        {
          x: Math.cos(angle) * level.radius,
          y: level.y,
          z: Math.sin(angle) * level.radius,
        },
        camera,
        viewport,
        basis,
      );
      if (!pt.visible) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(pt.x, pt.y);
        started = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
}

function drawRoundedLabel(ctx, text, x, y, muted) {
  ctx.save();
  ctx.font = '10px Consolas, "Courier New", monospace';
  const metrics = ctx.measureText(text);
  const padX = 5;
  const height = 16;
  const width = metrics.width + padX * 2;

  ctx.fillStyle = muted ? "rgba(244, 243, 237, 0.7)" : "rgba(248, 247, 242, 0.94)";
  ctx.fillRect(x - width / 2, y - height / 2, width, height);
  ctx.strokeStyle = muted ? "rgba(208, 207, 199, 0.45)" : "rgba(206, 205, 196, 0.9)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x - width / 2 + 0.5, y - height / 2 + 0.5, width - 1, height - 1);

  ctx.fillStyle = muted ? "rgba(162, 161, 153, 0.85)" : "#55564f";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawArrowhead(ctx, tipX, tipY, fromX, fromY, color, size) {
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(
    tipX - size * Math.cos(angle - Math.PI / 6.5),
    tipY - size * Math.sin(angle - Math.PI / 6.5),
  );
  ctx.lineTo(
    tipX - size * Math.cos(angle + Math.PI / 6.5),
    tipY - size * Math.sin(angle + Math.PI / 6.5),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const SLAB_PALETTES = Object.freeze({
  object: {
    top: "#5f946a",
    topEdge: "#446e4c",
    left: "#e4e3da",
    right: "#d2d1c6",
    bottom: "#bebdb2",
    edge: "#9d9c91",
  },
  array: {
    top: "#c4961a",
    topEdge: "#8a670d",
    left: "#e5e1d6",
    right: "#d4cfc2",
    bottom: "#c0bbb0",
    edge: "#9f9a8d",
  },
  value: {
    top: "#9d886f",
    topEdge: "#6e5f4d",
    left: "#e3e0d8",
    right: "#d2cec4",
    bottom: "#bdb9ae",
    edge: "#9c988e",
  },
  dimmed: {
    top: "#c9c8c0",
    topEdge: "#b3b2aa",
    left: "#e7e6df",
    right: "#dcdbd3",
    bottom: "#cecdc5",
    edge: "#c0bfb7",
  },
});

function toLocalPoints(slab, node, proj, scale, a, b, c, d) {
  const halfW = node.width / 2;
  const halfH = node.height / 2;
  const pts = [a, b, c, d];
  let out = "";
  for (let i = 0; i < 4; i += 1) {
    const lx = (pts[i].x - proj.x) / scale + halfW;
    const ly = (pts[i].y - proj.y) / scale + halfH;
    out += i === 0 ? `${lx.toFixed(1)},${ly.toFixed(1)}` : ` ${lx.toFixed(1)},${ly.toFixed(1)}`;
  }
  return out;
}

function updateSlabFace(poly, show, points, fill, stroke, strokeWidth) {
  if (!poly) return;
  if (!show) {
    poly.setAttribute("visibility", "hidden");
    return;
  }
  poly.setAttribute("visibility", "visible");
  poly.setAttribute("points", points);
  poly.setAttribute("fill", fill);
  poly.setAttribute("stroke", stroke);
  poly.setAttribute("stroke-width", strokeWidth);
}

function updateNodeSlabSvg(svgEl, slab, node, proj, scale, kind, options) {
  if (!svgEl) return;
  const { isDimmed, isHovered, isMatch } = options;
  const { front, back } = slab;
  const palette = isDimmed
    ? SLAB_PALETTES.dimmed
    : SLAB_PALETTES[kind] ?? SLAB_PALETTES.object;

  const sideStroke = isDimmed
    ? palette.edge
    : isHovered
      ? "#6e6d64"
      : isMatch
        ? "#807f75"
        : palette.edge;
  const topStroke = isDimmed
    ? palette.topEdge
    : isHovered
      ? "#24252190"
      : palette.topEdge;
  const strokeWidth = ((isHovered ? 1.15 : 0.9) / Math.max(0.24, scale)).toFixed(2);

  // Slight inset overlap behind the opaque DOM front face eliminates subpixel gaps
  const inset = 1 * scale;
  const iTL = { x: front.tl.x + inset, y: front.tl.y + inset };
  const iTR = { x: front.tr.x - inset, y: front.tr.y + inset };
  const iBR = { x: front.br.x - inset, y: front.br.y - inset };
  const iBL = { x: front.bl.x + inset, y: front.bl.y - inset };

  const faces = svgEl.children;
  updateSlabFace(
    faces[0],
    slab.showLeft,
    slab.showLeft ? toLocalPoints(slab, node, proj, scale, iTL, back.tl, back.bl, iBL) : "",
    palette.left,
    sideStroke,
    strokeWidth,
  );
  updateSlabFace(
    faces[1],
    slab.showRight,
    slab.showRight ? toLocalPoints(slab, node, proj, scale, iTR, back.tr, back.br, iBR) : "",
    palette.right,
    sideStroke,
    strokeWidth,
  );
  updateSlabFace(
    faces[2],
    slab.showBottom,
    slab.showBottom ? toLocalPoints(slab, node, proj, scale, iBL, iBR, back.br, back.bl) : "",
    palette.bottom,
    sideStroke,
    strokeWidth,
  );
  updateSlabFace(
    faces[3],
    slab.showTop,
    slab.showTop ? toLocalPoints(slab, node, proj, scale, iTL, iTR, back.tr, back.tl) : "",
    palette.top,
    topStroke,
    strokeWidth,
  );
}

function isBoxInFrontOfNodes(minX, minY, maxX, maxY, depth, edge, nodeRects, hoveredId) {
  let overlapsFarther = false;
  for (let i = 0; i < nodeRects.length; i += 1) {
    const rect = nodeRects[i];
    if (rect.id === edge.source || rect.id === edge.target) continue;
    if (rect.right < minX || rect.left > maxX || rect.bottom < minY || rect.top > maxY) {
      continue;
    }
    if (rect.id === hoveredId || rect.depth <= depth) {
      return false;
    }
    overlapsFarther = true;
  }
  return overlapsFarther;
}

function JsonGraph3DNode({
  node,
  searchQuery,
  isMatch,
  isDimmed,
  isHovered,
  onToggleArray,
  onHover,
  onFocusNode,
  registerRef,
}) {
  const { data } = node;
  const nodeClassName = [
    "json-graph-node",
    "json-graph-3d-node",
    `json-graph-${data.kind}`,
    isMatch ? "is-match" : "",
    isDimmed ? "is-dimmed" : "",
    isHovered ? "is-hovered" : "",
  ]
    .filter(Boolean)
    .join(" ");

  function renderProperties() {
    return (
      <div
        className="json-graph-properties"
        onWheel={(event) => {
          const el = event.currentTarget;
          if (el.scrollHeight > el.clientHeight) {
            event.stopPropagation();
          }
        }}
        onPointerDownCapture={(event) => event.stopPropagation()}
        onMouseDownCapture={(event) => event.stopPropagation()}
      >
        {data.properties.map((property) => (
          <div className="json-graph-property" key={property.name}>
            <span className="json-graph-property-name" title={property.name}>
              <HighlightedText text={property.name} query={searchQuery} />
            </span>
            <code className={`json-graph-value json-graph-value-${property.type}`}>
              <HighlightedText text={property.value} query={searchQuery} />
            </code>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={(el) => registerRef(node.id, el)}
      className={`json-graph-3d-node-wrap${isDimmed ? " is-dimmed" : ""}`}
      style={{
        width: `${node.width}px`,
        height: `${node.height}px`,
        visibility: "hidden",
      }}
    >
      <svg
        className="json-graph-3d-slab"
        width={node.width}
        height={node.height}
        aria-hidden="true"
      >
        <polygon strokeLinejoin="round" visibility="hidden" />
        <polygon strokeLinejoin="round" visibility="hidden" />
        <polygon strokeLinejoin="round" visibility="hidden" />
        <polygon strokeLinejoin="round" visibility="hidden" />
      </svg>
      <article
        className={nodeClassName}
        onPointerEnter={() => onHover(node.id)}
        onPointerLeave={() => onHover(null)}
        onDoubleClick={(event) => {
          event.stopPropagation();
          onFocusNode(node.id);
        }}
      >
      <div className="json-graph-node-heading">
        <strong title={data.pathLabel}>
          <HighlightedText text={data.label} query={searchQuery} />
        </strong>
        <div className="json-graph-node-heading-meta">
          {data.kind === "array" && data.nullCount > 0 && (
            <span
              className="json-graph-null-badge"
              title={`Contains ${data.nullCount} null ${
                data.nullCount === 1 ? "item" : "items"
              }`}
            >
              {data.nullCount} null
            </span>
          )}
          <span className="json-graph-node-kind">{data.kind}</span>
        </div>
      </div>
      <code className="json-graph-path" title={data.pathLabel}>
        {data.pathLabel}
      </code>
      {data.kind === "array" ? (
        data.itemCount === 0 ? (
          <p className="json-graph-empty">No items</p>
        ) : (
          <>
            <button
              className="json-graph-array-toggle"
              type="button"
              aria-expanded={data.isExpanded}
              aria-label={
                data.isExpanded
                  ? "Collapse array items"
                  : `Expand ${data.itemCount} array items`
              }
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onToggleArray(node.id);
              }}
            >
              {data.isExpanded
                ? "Collapse items"
                : `Expand ${data.itemCount} ${
                    data.itemCount === 1 ? "item" : "items"
                  }`}
            </button>
            {data.isExpanded && data.properties.length > 0 && renderProperties()}
            {data.isExpanded && data.childCount > 0 && (
              <p className="json-graph-empty">Child nodes connected below</p>
            )}
          </>
        )
      ) : data.properties.length > 0 ? (
        renderProperties()
      ) : data.isEmpty ? (
        <p className="json-graph-empty">No properties</p>
      ) : (
        <p className="json-graph-empty">Child nodes connected below</p>
      )}
      </article>
    </div>
  );
}

export default function JsonGraph3D({
  value,
  searchQuery = "",
  expandedArrayIds,
  onToggleArray,
  onToggleAllArrays,
  layoutKey,
  documentVersion = 0,
  graphMode,
  onChangeGraphMode,
}) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isAutoOrbit, setIsAutoOrbit] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const frontCanvasRef = useRef(null);
  const fullscreenButtonRef = useRef(null);
  const nodeElementsRef = useRef(new Map());

  const viewportRef = useRef({ width: 960, height: 640 });
  const cameraRef = useRef({ ...DEFAULT_CAMERA, target: { ...DEFAULT_CAMERA.target } });
  const cameraAnimRef = useRef(null);
  const nodeAnimRef = useRef(null);
  const renderedPosRef = useRef(new Map());
  const rafRef = useRef(null);
  const hasFittedRef = useRef(false);
  const autoOrbitRef = useRef(false);
  const hoveredIdRef = useRef(null);
  const lastFrameTimeRef = useRef(0);
  const pointersRef = useRef(new Map());
  const pinchDistRef = useRef(null);
  const pinchCenterRef = useRef(null);

  const trimmedSearch = searchQuery.trim();
  const isSearchActive = trimmedSearch.length > 0;

  const layout = useMemo(
    () => layoutJsonGraph3D(value, expandedArrayIds),
    [value, expandedArrayIds],
  );
  const layoutRef = useRef(layout);

  const expandableArrayIds = useMemo(
    () => getExpandableArrayIds(value),
    [value],
  );
  const allArraysExpanded =
    expandableArrayIds.length > 0 &&
    expandableArrayIds.every((id) => expandedArrayIds.has(id));

  const matchingNodeIds = useMemo(
    () => findMatchingGraphNodeIds(layout.nodes, trimmedSearch),
    [layout.nodes, trimmedSearch],
  );
  const matchingIdsRef = useRef(matchingNodeIds);
  const searchActiveRef = useRef(isSearchActive);

  useEffect(() => {
    autoOrbitRef.current = isAutoOrbit;
  }, [isAutoOrbit]);

  useEffect(() => {
    hoveredIdRef.current = hoveredNodeId;
  }, [hoveredNodeId]);

  useEffect(() => {
    matchingIdsRef.current = matchingNodeIds;
    searchActiveRef.current = isSearchActive;
  }, [matchingNodeIds, isSearchActive]);

  const registerNodeRef = useCallback((id, element) => {
    if (element) {
      nodeElementsRef.current.set(id, element);
    } else {
      nodeElementsRef.current.delete(id);
    }
  }, []);

  const drawFrame = useCallback((timestamp) => {
    rafRef.current = null;
    const now = timestamp ?? performance.now();
    const dt = lastFrameTimeRef.current
      ? Math.min(64, now - lastFrameTimeRef.current)
      : 16;
    lastFrameTimeRef.current = now;

    let needsNextFrame = false;

    // 1. Advance camera animation if active
    const camAnim = cameraAnimRef.current;
    if (camAnim) {
      const progress = (now - camAnim.startTime) / camAnim.duration;
      if (progress >= 1) {
        cameraRef.current = camAnim.to;
        cameraAnimRef.current = null;
      } else {
        cameraRef.current = interpolateCamera(camAnim.from, camAnim.to, progress);
        needsNextFrame = true;
      }
    } else if (autoOrbitRef.current && pointersRef.current.size === 0) {
      cameraRef.current = orbitCamera(cameraRef.current, dt * 0.00028, 0);
      needsNextFrame = true;
    }

    // 2. Advance node position transition if active
    const activeLayout = layoutRef.current;
    const posMap = renderedPosRef.current;
    const nodeAnim = nodeAnimRef.current;
    if (nodeAnim) {
      const progress = (now - nodeAnim.startTime) / nodeAnim.duration;
      const k = easeOutCubic(progress);
      for (const node of activeLayout.nodes) {
        const from = nodeAnim.from.get(node.id) ?? { x: node.x, y: node.y, z: node.z };
        posMap.set(node.id, {
          x: from.x + (node.x - from.x) * k,
          y: from.y + (node.y - from.y) * k,
          z: from.z + (node.z - from.z) * k,
        });
      }
      if (progress >= 1) {
        nodeAnimRef.current = null;
      } else {
        needsNextFrame = true;
      }
    } else {
      for (const node of activeLayout.nodes) {
        if (!posMap.has(node.id)) {
          posMap.set(node.id, { x: node.x, y: node.y, z: node.z });
        }
      }
    }

    const viewport = viewportRef.current;
    const camera = cameraRef.current;
    const basis = computeCameraBasis(camera);
    const canvas = canvasRef.current;
    const frontCanvas = frontCanvasRef.current;

    if (canvas) {
      const ctx = canvas.getContext("2d");
      const frontCtx = frontCanvas ? frontCanvas.getContext("2d") : null;
      if (ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(viewport.width * dpr);
        const targetH = Math.round(viewport.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        if (frontCanvas && (frontCanvas.width !== targetW || frontCanvas.height !== targetH)) {
          frontCanvas.width = targetW;
          frontCanvas.height = targetH;
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#f4f3ed";
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        if (frontCtx) {
          frontCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          frontCtx.clearRect(0, 0, viewport.width, viewport.height);
        }

        drawFloorGrid(ctx, activeLayout, camera, viewport, basis);

        const nodeById = new Map();
        const projectedNodes = new Map();
        const searchActive = searchActiveRef.current;
        const matchIds = matchingIdsRef.current;
        const hoveredId = hoveredIdRef.current;

        for (const node of activeLayout.nodes) {
          nodeById.set(node.id, node);
          const pos = posMap.get(node.id) ?? node;
          const proj = projectPoint3D(pos, camera, viewport, basis);
          const clampedScale = proj.visible
            ? Math.max(MIN_SCALE, Math.min(MAX_SCALE, proj.scale))
            : MIN_SCALE;
          projectedNodes.set(node.id, { pos, proj, node, clampedScale });
        }

        // Draw subtle ground shadows & vertical drop-lines
        for (const node of activeLayout.nodes) {
          const entry = projectedNodes.get(node.id);
          if (!entry || !entry.proj.visible) continue;
          const { pos, proj, clampedScale } = entry;
          const floorPoint = projectPoint3D(
            { x: pos.x, y: activeLayout.floorY, z: pos.z },
            camera,
            viewport,
            basis,
          );
          if (!floorPoint.visible) continue;

          const bottomPoint = {
            x: proj.x,
            y: proj.y + (node.height * clampedScale) / 2,
            visible: true,
          };

          const isFocused = hoveredId === node.id || (searchActive && matchIds.has(node.id));
          const isDimmed = searchActive && !matchIds.has(node.id);

          // Ground shadow ellipse
          const heightAboveFloor = Math.max(0, pos.y - activeLayout.floorY);
          const shadowScale = Math.max(0.35, 1 - heightAboveFloor / 2600);
          const rx = Math.max(8, node.width * 0.34 * floorPoint.scale * shadowScale);
          const ry = Math.max(3, rx * (0.28 + Math.abs(Math.sin(camera.pitch)) * 0.32));
          ctx.fillStyle = isDimmed
            ? "rgba(36, 37, 33, 0.025)"
            : isFocused
              ? "rgba(37, 99, 235, 0.12)"
              : "rgba(36, 37, 33, 0.065)";
          ctx.beginPath();
          ctx.ellipse(floorPoint.x, floorPoint.y, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();

          // Vertical drop-line
          if (bottomPoint.visible) {
            ctx.save();
            ctx.setLineDash([2, 4]);
            ctx.strokeStyle = isFocused
              ? "rgba(37, 99, 235, 0.45)"
              : isDimmed
                ? "rgba(190, 189, 180, 0.15)"
                : "rgba(166, 165, 155, 0.36)";
            ctx.lineWidth = isFocused ? 1.25 : 1;
            ctx.beginPath();
            ctx.moveTo(bottomPoint.x, bottomPoint.y);
            ctx.lineTo(floorPoint.x, floorPoint.y);
            ctx.stroke();
            ctx.setLineDash([]);

            // Ground anchor dot
            ctx.fillStyle = isFocused
              ? "rgba(37, 99, 235, 0.7)"
              : isDimmed
                ? "rgba(180, 179, 170, 0.25)"
                : "rgba(138, 137, 128, 0.55)";
            ctx.beginPath();
            ctx.arc(floorPoint.x, floorPoint.y, isFocused ? 2.8 : 1.9, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        // Depth-sort edges (farthest first) and cache geometry for front-pass occlusion
        const edgeDrawList = [];
        for (const edge of activeLayout.edges) {
          const src = projectedNodes.get(edge.source);
          const tgt = projectedNodes.get(edge.target);
          if (!src || !tgt) continue;
          const midDepth = (src.proj.depth + tgt.proj.depth) / 2;
          edgeDrawList.push({ edge, src, tgt, midDepth });
        }
        edgeDrawList.sort((a, b) => b.midDepth - a.midDepth);

        const drawnEdges = [];
        for (const { edge, src, tgt } of edgeDrawList) {
          const p0 = computeNodeAnchor3D(
            src.node,
            src.pos,
            src.proj,
            basis,
            src.clampedScale,
            "bottom",
          );
          const p3 = computeNodeAnchor3D(
            tgt.node,
            tgt.pos,
            tgt.proj,
            basis,
            tgt.clampedScale,
            "top",
          );
          const verticalSpan = Math.max(80, Math.abs(p0.y - p3.y) * 0.52);
          const p1 = { x: p0.x, y: p0.y - verticalSpan, z: p0.z };
          const p2 = { x: p3.x, y: p3.y + verticalSpan, z: p3.z };

          const points = [];
          let hasStartAnchor = false;
          let hasEndAnchor = false;
          for (let i = 0; i <= EDGE_SAMPLES; i += 1) {
            const worldPt = evalCubicBezier3D(p0, p1, p2, p3, i / EDGE_SAMPLES);
            const screenPt = projectPoint3D(worldPt, camera, viewport, basis);
            if (!screenPt.visible) continue;
            if (i === 0 && src.proj.visible) hasStartAnchor = true;
            if (i === EDGE_SAMPLES && tgt.proj.visible) hasEndAnchor = true;
            points.push(screenPt);
          }
          if (points.length < 2) continue;

          const connectsMatch =
            searchActive && matchIds.has(edge.source) && matchIds.has(edge.target);
          const isDimmed = searchActive && !connectsMatch;
          const isHighlighted =
            connectsMatch || hoveredId === edge.source || hoveredId === edge.target;

          const avgScale =
            (points[0].scale + points[points.length - 1].scale) / 2;
          const strokeColor = isDimmed
            ? "rgba(208, 207, 199, 0.45)"
            : isHighlighted
              ? "rgba(37, 99, 235, 0.85)"
              : "rgba(128, 127, 118, 0.78)";
          const lineWidth = isHighlighted
            ? 2
            : Math.max(1, Math.min(2, avgScale * 2.1));

          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = lineWidth;
          ctx.beginPath();
          ctx.moveTo(points[0].x, points[0].y);
          for (let i = 1; i < points.length; i += 1) {
            ctx.lineTo(points[i].x, points[i].y);
          }
          ctx.stroke();

          // Anchor dots at start/end
          const start = points[0];
          const end = points[points.length - 1];
          const prev = points[points.length - 2];
          const startDotRadius = Math.max(2, Math.min(3.5, start.scale * 4));
          const arrowSize = Math.max(5.5, Math.min(9.5, end.scale * 11));
          if (hasStartAnchor) {
            ctx.fillStyle = strokeColor;
            ctx.beginPath();
            ctx.arc(start.x, start.y, startDotRadius, 0, Math.PI * 2);
            ctx.fill();
          }

          if (hasEndAnchor) {
            drawArrowhead(ctx, end.x, end.y, prev.x, prev.y, strokeColor, arrowSize);
          }

          // Edge label pill at midpoint
          if (edge.label && avgScale > 0.32) {
            const mid = points[Math.floor(points.length / 2)];
            drawRoundedLabel(ctx, edge.label, mid.x, mid.y, isDimmed);
          }
          ctx.restore();

          drawnEdges.push({
            edge,
            points,
            avgScale,
            strokeColor,
            lineWidth,
            startDotRadius,
            arrowSize,
            hasStartAnchor,
            hasEndAnchor,
            isDimmed,
          });
        }

        // Depth-sort nodes (farthest first) for both 3D slab drawing and DOM z-order
        const depthOrdered = activeLayout.nodes
          .map((node) => ({ node, proj: projectedNodes.get(node.id)?.proj }))
          .filter((item) => item.proj);

        depthOrdered.sort((a, b) => b.proj.depth - a.proj.depth);

        const maxIndex = depthOrdered.length;
        const margin = 320;
        const nodeRects = [];
        for (let i = 0; i < maxIndex; i += 1) {
          const { node, proj } = depthOrdered[i];
          const el = nodeElementsRef.current.get(node.id);

          const offscreen =
            !proj.visible ||
            proj.x < -margin ||
            proj.x > viewport.width + margin ||
            proj.y < -margin ||
            proj.y > viewport.height + margin;

          if (offscreen) {
            if (el) el.style.visibility = "hidden";
            continue;
          }

          const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, proj.scale));
          const isMatch = searchActive && matchIds.has(node.id);
          const isDimmed = searchActive && !isMatch;
          const isHovered = hoveredId === node.id;
          const opacity = isDimmed
            ? 0.3
            : Math.max(0.68, Math.min(1, 0.56 + clampedScale * 0.55));

          const slab = computeNodeSlab(node, proj, camera, viewport, clampedScale);
          if (el) {
            updateNodeSlabSvg(
              el.firstElementChild,
              slab,
              node,
              proj,
              clampedScale,
              node.data.kind,
              { isDimmed, isHovered, isMatch },
            );
          }

          nodeRects.push({
            id: node.id,
            depth: proj.depth,
            left: Math.min(slab.front.tl.x, slab.back.tl.x),
            right: Math.max(slab.front.tr.x, slab.back.tr.x),
            top: Math.min(slab.front.tl.y, slab.back.tl.y),
            bottom: Math.max(slab.front.bl.y, slab.back.bl.y),
          });

          if (!el) continue;
          el.style.visibility = "visible";
          el.style.zIndex = String(isHovered ? maxIndex + 20 : i + 1);
          el.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${clampedScale.toFixed(3)})`;
          el.style.opacity = opacity.toFixed(2);
          el.classList.toggle("is-compact", clampedScale < COMPACT_SCALE_THRESHOLD);
        }

        // Front overlay pass: redraw edge segments that lie closer than overlapped nodes
        if (frontCtx && nodeRects.length > 0) {
          for (let e = 0; e < drawnEdges.length; e += 1) {
            const {
              edge,
              points,
              avgScale,
              strokeColor,
              lineWidth,
              startDotRadius,
              arrowSize,
              hasStartAnchor,
              hasEndAnchor,
              isDimmed,
            } = drawnEdges[e];

            const pad = lineWidth + 1;
            let drawing = false;
            frontCtx.save();
            frontCtx.strokeStyle = strokeColor;
            frontCtx.lineWidth = lineWidth;
            frontCtx.lineCap = "round";
            frontCtx.lineJoin = "round";
            frontCtx.beginPath();

            for (let i = 1; i < points.length; i += 1) {
              const a = points[i - 1];
              const b = points[i];
              const segDepth = (a.depth + b.depth) / 2;
              const inFront = isBoxInFrontOfNodes(
                Math.min(a.x, b.x) - pad,
                Math.min(a.y, b.y) - pad,
                Math.max(a.x, b.x) + pad,
                Math.max(a.y, b.y) + pad,
                segDepth,
                edge,
                nodeRects,
                hoveredId,
              );
              if (inFront) {
                if (!drawing) {
                  frontCtx.moveTo(a.x, a.y);
                  drawing = true;
                }
                frontCtx.lineTo(b.x, b.y);
              } else {
                drawing = false;
              }
            }
            frontCtx.stroke();

            const start = points[0];
            if (
              hasStartAnchor &&
              isBoxInFrontOfNodes(
                start.x - startDotRadius,
                start.y - startDotRadius,
                start.x + startDotRadius,
                start.y + startDotRadius,
                start.depth,
                edge,
                nodeRects,
                hoveredId,
              )
            ) {
              frontCtx.fillStyle = strokeColor;
              frontCtx.beginPath();
              frontCtx.arc(start.x, start.y, startDotRadius, 0, Math.PI * 2);
              frontCtx.fill();
            }

            const end = points[points.length - 1];
            const prev = points[points.length - 2];
            if (
              hasEndAnchor &&
              isBoxInFrontOfNodes(
                end.x - arrowSize,
                end.y - arrowSize,
                end.x + arrowSize,
                end.y + arrowSize,
                end.depth,
                edge,
                nodeRects,
                hoveredId,
              )
            ) {
              drawArrowhead(frontCtx, end.x, end.y, prev.x, prev.y, strokeColor, arrowSize);
            }

            if (edge.label && avgScale > 0.32) {
              const mid = points[Math.floor(points.length / 2)];
              const labelHalfW = edge.label.length * 3.1 + 6;
              const labelHalfH = 9;
              if (
                isBoxInFrontOfNodes(
                  mid.x - labelHalfW,
                  mid.y - labelHalfH,
                  mid.x + labelHalfW,
                  mid.y + labelHalfH,
                  mid.depth,
                  edge,
                  nodeRects,
                  hoveredId,
                )
              ) {
                drawRoundedLabel(frontCtx, edge.label, mid.x, mid.y, isDimmed);
              }
            }
            frontCtx.restore();
          }
        }
      }
    }

    if (needsNextFrame) {
      rafRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, []);

  const scheduleFrame = useCallback(() => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(drawFrame);
    }
  }, [drawFrame]);

  const animateCameraTo = useCallback(
    (nextCamera, duration = TRANSITION_MS) => {
      if (prefersReducedMotion() || duration <= 0) {
        cameraAnimRef.current = null;
        cameraRef.current = nextCamera;
      } else {
        cameraAnimRef.current = {
          from: {
            ...cameraRef.current,
            target: { ...cameraRef.current.target },
          },
          to: nextCamera,
          startTime: performance.now(),
          duration,
        };
      }
      scheduleFrame();
    },
    [scheduleFrame],
  );

  const fitView = useCallback(
    (animate = true, resetAngles = false) => {
      const { width, height } = viewportRef.current;
      const baseCamera = resetAngles ? DEFAULT_CAMERA : cameraRef.current;
      const targetCam = fitCameraToBounds(
        layoutRef.current.bounds,
        width,
        height,
        baseCamera,
      );
      animateCameraTo(targetCam, animate ? TRANSITION_MS : 0);
    },
    [animateCameraTo],
  );

  const focusNode = useCallback(
    (nodeId) => {
      const node = layoutRef.current.nodes.find((item) => item.id === nodeId);
      if (!node) return;
      const pos = renderedPosRef.current.get(nodeId) ?? node;
      const targetCam = {
        ...cameraRef.current,
        target: { x: pos.x, y: pos.y, z: pos.z },
        distance: Math.min(cameraRef.current.distance, 860),
      };
      animateCameraTo(targetCam, TRANSITION_MS);
    },
    [animateCameraTo],
  );

  // Sync layout updates and animate nodes smoothly when arrays expand/collapse
  useEffect(() => {
    const prevLayout = layoutRef.current;
    const prevPos = new Map(renderedPosRef.current);
    const parentById = new Map();
    for (const edge of layout.edges) {
      parentById.set(edge.target, edge.source);
    }

    layoutRef.current = layout;

    const shouldAnimate =
      hasFittedRef.current &&
      prevLayout.nodes.length > 0 &&
      !prefersReducedMotion();

    if (!shouldAnimate) {
      nodeAnimRef.current = null;
      const nextPos = new Map();
      for (const node of layout.nodes) {
        nextPos.set(node.id, { x: node.x, y: node.y, z: node.z });
      }
      renderedPosRef.current = nextPos;
    } else {
      const fromMap = new Map();
      for (const node of layout.nodes) {
        if (prevPos.has(node.id)) {
          fromMap.set(node.id, prevPos.get(node.id));
        } else {
          const parentId = parentById.get(node.id);
          const parentPos = parentId ? prevPos.get(parentId) : null;
          fromMap.set(
            node.id,
            parentPos ?? { x: node.x, y: node.y + 80, z: node.z },
          );
        }
      }
      nodeAnimRef.current = {
        from: fromMap,
        startTime: performance.now(),
        duration: TRANSITION_MS,
      };
    }

    scheduleFrame();
  }, [layout, scheduleFrame]);

  // Refit camera when a new document loads or switching layout/fullscreen
  useEffect(() => {
    if (!hasFittedRef.current) return;
    const timer = window.setTimeout(() => fitView(true, false), 60);
    return () => window.clearTimeout(timer);
  }, [documentVersion, layoutKey, isFullscreen, fitView]);

  // Redraw when search or hover changes
  useEffect(() => {
    scheduleFrame();
  }, [matchingNodeIds, isSearchActive, hoveredNodeId, isAutoOrbit, scheduleFrame]);

  // ResizeObserver keeps DPR canvas crisp and fits initial view accurately
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;

    function updateSize() {
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      viewportRef.current = { width: rect.width, height: rect.height };
      const isInitialRender = !hasFittedRef.current;
      if (isInitialRender) {
        hasFittedRef.current = true;
        cameraRef.current = fitCameraToBounds(
          layoutRef.current.bounds,
          rect.width,
          rect.height,
          DEFAULT_CAMERA,
        );
      }
      if (isInitialRender) {
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        drawFrame(performance.now());
      } else {
        scheduleFrame();
      }
    }

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [drawFrame, scheduleFrame]);

  // Keyboard shortcuts (Escape exits fullscreen; R resets; arrows orbit; +/- zoom; Space toggles auto-orbit)
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === "Escape" && isFullscreen && !event.defaultPrevented) {
        event.preventDefault();
        setIsFullscreen(false);
        fullscreenButtonRef.current?.focus();
        return;
      }

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = event.metaKey || event.ctrlKey;
      if (mod) return;

      switch (event.key) {
        case "r":
        case "R":
          event.preventDefault();
          fitView(true, true);
          break;
        case "+":
        case "=":
          event.preventDefault();
          animateCameraTo(zoomCamera(cameraRef.current, 0.8), 160);
          break;
        case "-":
        case "_":
          event.preventDefault();
          animateCameraTo(zoomCamera(cameraRef.current, 1.25), 160);
          break;
        case " ":
          if (stageRef.current?.contains(document.activeElement) || document.activeElement === stageRef.current) {
            event.preventDefault();
            setIsAutoOrbit((current) => !current);
          }
          break;
        case "ArrowLeft":
          event.preventDefault();
          cameraAnimRef.current = null;
          cameraRef.current = event.shiftKey
            ? panCamera(cameraRef.current, 48, 0, viewportRef.current)
            : orbitCamera(cameraRef.current, 0.14, 0);
          scheduleFrame();
          break;
        case "ArrowRight":
          event.preventDefault();
          cameraAnimRef.current = null;
          cameraRef.current = event.shiftKey
            ? panCamera(cameraRef.current, -48, 0, viewportRef.current)
            : orbitCamera(cameraRef.current, -0.14, 0);
          scheduleFrame();
          break;
        case "ArrowUp":
          event.preventDefault();
          cameraAnimRef.current = null;
          cameraRef.current = event.shiftKey
            ? panCamera(cameraRef.current, 0, 48, viewportRef.current)
            : orbitCamera(cameraRef.current, 0, 0.11);
          scheduleFrame();
          break;
        case "ArrowDown":
          event.preventDefault();
          cameraAnimRef.current = null;
          cameraRef.current = event.shiftKey
            ? panCamera(cameraRef.current, 0, -48, viewportRef.current)
            : orbitCamera(cameraRef.current, 0, -0.11);
          scheduleFrame();
          break;
        default:
          break;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen, fitView, animateCameraTo, scheduleFrame]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  function handlePointerDown(event) {
    if (event.target instanceof Element && event.target.closest("button, .json-graph-floating-bar, .json-graph-3d-controls")) {
      return;
    }
    if (event.pointerType === "mouse" && event.button > 2) return;

    stageRef.current?.focus({ preventScroll: true });

    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      button: event.button,
      shiftKey: event.shiftKey,
      moved: false,
      captured: false,
    });

    if (pointersRef.current.size === 2) {
      cameraAnimRef.current = null;
      const [a, b] = [...pointersRef.current.values()];
      pinchDistRef.current = Math.hypot(b.x - a.x, b.y - a.y);
      pinchCenterRef.current = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setIsDragging(true);
    }
  }

  function handlePointerMove(event) {
    const prev = pointersRef.current.get(event.pointerId);
    if (!prev) return;

    const dx = event.clientX - prev.x;
    const dy = event.clientY - prev.y;
    const totalMove = Math.hypot(event.clientX - prev.startX, event.clientY - prev.startY);
    const moved = prev.moved || totalMove >= 4 || pointersRef.current.size >= 2;
    let captured = prev.captured;

    if (moved && !captured) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      captured = true;
      cameraAnimRef.current = null;
      setIsDragging(true);
    }

    pointersRef.current.set(event.pointerId, {
      ...prev,
      x: event.clientX,
      y: event.clientY,
      shiftKey: event.shiftKey,
      moved,
      captured,
    });

    if (!moved) return;

    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const nextDist = Math.hypot(b.x - a.x, b.y - a.y);
      const nextCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinchDistRef.current && nextDist > 0) {
        cameraRef.current = zoomCamera(
          cameraRef.current,
          pinchDistRef.current / nextDist,
        );
      }
      if (pinchCenterRef.current) {
        cameraRef.current = panCamera(
          cameraRef.current,
          nextCenter.x - pinchCenterRef.current.x,
          nextCenter.y - pinchCenterRef.current.y,
          viewportRef.current,
        );
      }
      pinchDistRef.current = nextDist;
      pinchCenterRef.current = nextCenter;
      scheduleFrame();
      return;
    }

    const shouldPan = prev.shiftKey || event.shiftKey || prev.button === 1 || prev.button === 2;
    if (shouldPan) {
      cameraRef.current = panCamera(cameraRef.current, dx, dy, viewportRef.current);
    } else {
      cameraRef.current = orbitCamera(cameraRef.current, -dx * 0.0072, dy * 0.0062);
    }
    scheduleFrame();
  }

  function handlePointerUp(event) {
    const prev = pointersRef.current.get(event.pointerId);
    if (prev?.captured && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
      pinchCenterRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      setIsDragging(false);
    }
  }

  function handleWheel(event) {
    event.preventDefault();
    cameraAnimRef.current = null;
    const factor = Math.exp(Math.max(-240, Math.min(240, event.deltaY)) * 0.0014);
    cameraRef.current = zoomCamera(cameraRef.current, factor);
    scheduleFrame();
  }

  function handleToggleAll() {
    onToggleAllArrays(allArraysExpanded ? [] : expandableArrayIds);
    window.setTimeout(() => fitView(true, false), 90);
  }

  return (
    <section
      className={`json-graph-panel json-graph-3d-panel${isFullscreen ? " is-fullscreen" : ""}`}
      aria-label={isFullscreen ? "Fullscreen 3D JSON object graph" : "3D JSON object graph"}
    >
      <div
        ref={stageRef}
        className={`json-graph-3d-stage${isDragging ? " is-dragging" : ""}`}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas ref={canvasRef} className="json-graph-3d-canvas" aria-hidden="true" />
        <canvas
          ref={frontCanvasRef}
          className="json-graph-3d-canvas json-graph-3d-canvas-front"
          aria-hidden="true"
        />

        <div className="json-graph-3d-nodes">
          {layout.nodes.map((node) => {
            const isMatch = isSearchActive && matchingNodeIds.has(node.id);
            const isDimmed = isSearchActive && !isMatch;
            return (
              <JsonGraph3DNode
                key={node.id}
                node={node}
                searchQuery={isMatch ? trimmedSearch : ""}
                isMatch={isMatch}
                isDimmed={isDimmed}
                isHovered={hoveredNodeId === node.id}
                onToggleArray={onToggleArray}
                onHover={setHoveredNodeId}
                onFocusNode={focusNode}
                registerRef={registerNodeRef}
              />
            );
          })}
        </div>

        <GraphToolbar
          nodeCount={layout.nodes.length}
          graphMode={graphMode}
          onChangeGraphMode={onChangeGraphMode}
          hasExpandableArrays={expandableArrayIds.length > 0}
          allArraysExpanded={allArraysExpanded}
          onToggleAll={handleToggleAll}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((current) => !current)}
          fullscreenButtonRef={fullscreenButtonRef}
        />

        <div className="json-graph-3d-hint" aria-hidden="true">
          Drag to orbit · Scroll to zoom · Shift+drag to pan · Double-click node to focus
        </div>

        <div className="json-graph-3d-controls" role="group" aria-label="3D camera controls">
          <button
            className="json-graph-3d-control-button"
            type="button"
            aria-label="Zoom in"
            title="Zoom in (+)"
            onClick={() => animateCameraTo(zoomCamera(cameraRef.current, 0.78), 180)}
          >
            <ZoomInIcon />
          </button>
          <button
            className="json-graph-3d-control-button"
            type="button"
            aria-label="Zoom out"
            title="Zoom out (−)"
            onClick={() => animateCameraTo(zoomCamera(cameraRef.current, 1.28), 180)}
          >
            <ZoomOutIcon />
          </button>
          <button
            className="json-graph-3d-control-button"
            type="button"
            aria-label="Reset 3D view"
            title="Reset & fit view (R)"
            onClick={() => fitView(true, true)}
          >
            <FitViewIcon />
          </button>
          <button
            className={`json-graph-3d-control-button${isAutoOrbit ? " is-active" : ""}`}
            type="button"
            aria-pressed={isAutoOrbit}
            aria-label={isAutoOrbit ? "Pause auto-orbit" : "Auto-orbit camera"}
            title={isAutoOrbit ? "Pause auto-orbit (Space)" : "Auto-orbit camera (Space)"}
            onClick={() => setIsAutoOrbit((current) => !current)}
          >
            <OrbitIcon active={isAutoOrbit} />
          </button>
        </div>
      </div>
    </section>
  );
}
