import { getVisibleJsonGraph } from "./jsonGraph.js";

export const DEFAULT_CAMERA = Object.freeze({
  yaw: 0.5,
  pitch: 0.34,
  distance: 1350,
  target: { x: 0, y: 0, z: 0 },
  fov: 46,
  near: 60,
});

const LEVEL_GAP = 360;
const MIN_NODE_SPACING = 360;
const FLOOR_OFFSET = 210;
const MIN_PITCH = -1.42;
const MAX_PITCH = 1.42;
const MIN_DISTANCE = 260;
const MAX_DISTANCE = 9000;
const NODE_THICKNESS = Object.freeze({
  root: 22,
  object: 16,
  array: 14,
  value: 11,
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function buildAdjacency(nodes, edges) {
  const childrenById = new Map();
  const hasParent = new Set();

  for (const node of nodes) {
    childrenById.set(node.id, []);
  }
  for (const edge of edges) {
    const children = childrenById.get(edge.source);
    if (children) children.push(edge.target);
    hasParent.add(edge.target);
  }

  const root = nodes.find((node) => !hasParent.has(node.id)) ?? nodes[0] ?? null;
  return { root, childrenById };
}

function computeMinimumRingRadius(angles, minSpacing) {
  if (angles.length <= 1) return 0;

  const sorted = [...angles].sort((a, b) => a - b);
  let requiredRadius = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
    const gap = Math.max(0.01, Math.min(Math.PI, next - current));
    const needed = minSpacing / (2 * Math.sin(gap / 2));
    if (needed > requiredRadius) {
      requiredRadius = needed;
    }
  }

  return Math.min(requiredRadius, 2800);
}

/**
 * Computes a deterministic 3D radial-tiered hierarchy layout for the visible JSON graph.
 * Root sits at the top center; each depth level steps downward along -Y,
 * and siblings fan out across the XZ plane inside leaf-weighted angular wedges.
 */
export function layoutJsonGraph3D(value, expandedArrayIds = new Set()) {
  const { nodes, edges } = getVisibleJsonGraph(value, expandedArrayIds);
  if (nodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      levels: [],
      floorY: -FLOOR_OFFSET,
      bounds: {
        minX: -200,
        maxX: 200,
        minY: -200,
        maxY: 200,
        minZ: -200,
        maxZ: 200,
        center: { x: 0, y: 0, z: 0 },
        radius: 300,
      },
    };
  }

  const { root, childrenById } = buildAdjacency(nodes, edges);
  const weightById = new Map();
  const depthById = new Map();
  const angleById = new Map();

  function computeWeight(nodeId) {
    const children = childrenById.get(nodeId) ?? [];
    if (children.length === 0) {
      weightById.set(nodeId, 1);
      return 1;
    }
    let total = 0;
    for (const childId of children) {
      total += computeWeight(childId);
    }
    weightById.set(nodeId, total);
    return total;
  }

  function assignAngles(nodeId, depth, startAngle, endAngle) {
    depthById.set(nodeId, depth);
    angleById.set(nodeId, (startAngle + endAngle) / 2);

    const children = childrenById.get(nodeId) ?? [];
    if (children.length === 0) return;

    const totalWeight = children.reduce(
      (sum, childId) => sum + (weightById.get(childId) ?? 1),
      0,
    );
    let cursor = startAngle;
    for (const childId of children) {
      const share = (weightById.get(childId) ?? 1) / totalWeight;
      const span = (endAngle - startAngle) * share;
      assignAngles(childId, depth + 1, cursor, cursor + span);
      cursor += span;
    }
  }

  // Slight angular phase so a 2-child tree spreads across both X and Z immediately.
  const phaseOffset = -Math.PI / 5;
  computeWeight(root.id);
  assignAngles(root.id, 0, phaseOffset, phaseOffset + Math.PI * 2);

  const nodesByDepth = new Map();
  let maxDepth = 0;
  for (const node of nodes) {
    const depth = depthById.get(node.id) ?? 0;
    if (depth > maxDepth) maxDepth = depth;
    const list = nodesByDepth.get(depth) ?? [];
    list.push(node);
    nodesByDepth.set(depth, list);
  }

  const radiusByDepth = new Map();
  let runningRadius = 0;
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    if (depth === 0) {
      radiusByDepth.set(0, 0);
      continue;
    }
    const levelNodes = nodesByDepth.get(depth) ?? [];
    if (levelNodes.length <= 1) {
      radiusByDepth.set(depth, 0);
      continue;
    }
    const angles = levelNodes.map((node) => angleById.get(node.id) ?? 0);
    const minNeeded = computeMinimumRingRadius(angles, MIN_NODE_SPACING);
    const baseRing = runningRadius > 0 ? runningRadius + 150 : 230;
    const levelRadius = Math.max(minNeeded, Math.min(baseRing, 1400));
    radiusByDepth.set(depth, levelRadius);
    runningRadius = Math.max(runningRadius, levelRadius);
  }

  const totalHeight = maxDepth * LEVEL_GAP;
  const topY = totalHeight / 2;

  const positionedNodes = nodes.map((node) => {
    const depth = depthById.get(node.id) ?? 0;
    const angle = angleById.get(node.id) ?? 0;
    const radius = radiusByDepth.get(depth) ?? 0;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const y = topY - depth * LEVEL_GAP;

    return {
      ...node,
      depth,
      angle,
      ringRadius: radius,
      x,
      y,
      z,
    };
  });

  const levels = [];
  for (let depth = 0; depth <= maxDepth; depth += 1) {
    const radius = radiusByDepth.get(depth) ?? 0;
    levels.push({
      depth,
      y: topY - depth * LEVEL_GAP,
      radius,
      count: (nodesByDepth.get(depth) ?? []).length,
    });
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const node of positionedNodes) {
    const halfW = node.width / 2;
    const halfH = node.height / 2;
    if (node.x - halfW < minX) minX = node.x - halfW;
    if (node.x + halfW > maxX) maxX = node.x + halfW;
    if (node.y - halfH < minY) minY = node.y - halfH;
    if (node.y + halfH > maxY) maxY = node.y + halfH;
    if (node.z - halfW < minZ) minZ = node.z - halfW;
    if (node.z + halfW > maxZ) maxZ = node.z + halfW;
  }

  const center = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };
  const dx = (maxX - minX) / 2;
  const dy = (maxY - minY) / 2;
  const dz = (maxZ - minZ) / 2;
  const radius = Math.max(240, Math.hypot(dx, dy, dz));

  const floorY = minY - FLOOR_OFFSET;

  return {
    nodes: positionedNodes,
    edges,
    levels,
    floorY,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ, center, radius },
  };
}

export function computeCameraBasis(camera) {
  const cosPitch = Math.cos(camera.pitch);
  const sinPitch = Math.sin(camera.pitch);
  const sinYaw = Math.sin(camera.yaw);
  const cosYaw = Math.cos(camera.yaw);

  const eye = {
    x: camera.target.x + camera.distance * cosPitch * sinYaw,
    y: camera.target.y + camera.distance * sinPitch,
    z: camera.target.z + camera.distance * cosPitch * cosYaw,
  };

  const forward = {
    x: -cosPitch * sinYaw,
    y: -sinPitch,
    z: -cosPitch * cosYaw,
  };

  const right = {
    x: cosYaw,
    y: 0,
    z: -sinYaw,
  };

  const up = {
    x: -sinPitch * sinYaw,
    y: cosPitch,
    z: -sinPitch * cosYaw,
  };

  return { eye, forward, right, up };
}

export function projectPoint3D(point, camera, viewport, basis = computeCameraBasis(camera)) {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  const fovRad = ((camera.fov ?? DEFAULT_CAMERA.fov) * Math.PI) / 180;
  const near = camera.near ?? DEFAULT_CAMERA.near;
  const focalLength = height / 2 / Math.tan(fovRad / 2);

  const rx = point.x - basis.eye.x;
  const ry = point.y - basis.eye.y;
  const rz = point.z - basis.eye.z;

  const cx = rx * basis.right.x + ry * basis.right.y + rz * basis.right.z;
  const cy = rx * basis.up.x + ry * basis.up.y + rz * basis.up.z;
  const cz = rx * basis.forward.x + ry * basis.forward.y + rz * basis.forward.z;

  if (cz <= near) {
    return { x: 0, y: 0, scale: 0, depth: cz, visible: false };
  }

  const scale = focalLength / cz;
  return {
    x: width / 2 + cx * scale,
    y: height / 2 - cy * scale,
    scale,
    depth: cz,
    visible: true,
  };
}

export function fitCameraToBounds(bounds, width, height, current = DEFAULT_CAMERA) {
  const fov = current.fov ?? DEFAULT_CAMERA.fov;
  const fovRad = (fov * Math.PI) / 180;
  const safeHeight = Math.max(1, height);
  const safeWidth = Math.max(1, width);
  const aspect = safeWidth / safeHeight;
  const hFovRad = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
  const limitingHalfFov = Math.min(fovRad, hFovRad) / 2;

  const radius = Math.max(220, bounds?.radius ?? 300);
  const fitDistance = (radius / Math.sin(limitingHalfFov)) * 0.92;

  return {
    yaw: current.yaw ?? DEFAULT_CAMERA.yaw,
    pitch: clamp(current.pitch ?? DEFAULT_CAMERA.pitch, MIN_PITCH, MAX_PITCH),
    distance: clamp(fitDistance, MIN_DISTANCE, MAX_DISTANCE),
    target: {
      x: bounds?.center?.x ?? 0,
      y: bounds?.center?.y ?? 0,
      z: bounds?.center?.z ?? 0,
    },
    fov,
    near: current.near ?? DEFAULT_CAMERA.near,
  };
}

export function orbitCamera(camera, deltaYaw, deltaPitch) {
  return {
    ...camera,
    yaw: camera.yaw + deltaYaw,
    pitch: clamp(camera.pitch + deltaPitch, MIN_PITCH, MAX_PITCH),
  };
}

export function zoomCamera(camera, factor) {
  return {
    ...camera,
    distance: clamp(camera.distance * factor, MIN_DISTANCE, MAX_DISTANCE),
  };
}

export function panCamera(camera, deltaScreenX, deltaScreenY, viewport) {
  const safeHeight = Math.max(1, viewport.height);
  const fovRad = ((camera.fov ?? DEFAULT_CAMERA.fov) * Math.PI) / 180;
  const focalLength = safeHeight / 2 / Math.tan(fovRad / 2);
  const worldPerPixel = camera.distance / focalLength;
  const { right, up } = computeCameraBasis(camera);

  return {
    ...camera,
    target: {
      x: camera.target.x - (deltaScreenX * right.x - deltaScreenY * up.x) * worldPerPixel,
      y: camera.target.y - (deltaScreenX * right.y - deltaScreenY * up.y) * worldPerPixel,
      z: camera.target.z - (deltaScreenX * right.z - deltaScreenY * up.z) * worldPerPixel,
    },
  };
}

export function easeOutCubic(t) {
  const clamped = clamp(t, 0, 1);
  return 1 - (1 - clamped) ** 3;
}

export function interpolateCamera(from, to, t) {
  const k = easeOutCubic(t);
  return {
    ...to,
    yaw: from.yaw + (to.yaw - from.yaw) * k,
    pitch: from.pitch + (to.pitch - from.pitch) * k,
    distance: from.distance + (to.distance - from.distance) * k,
    target: {
      x: from.target.x + (to.target.x - from.target.x) * k,
      y: from.target.y + (to.target.y - from.target.y) * k,
      z: from.target.z + (to.target.z - from.target.z) * k,
    },
  };
}

export function getNodeThickness(node) {
  if (node?.depth === 0) return NODE_THICKNESS.root;
  const kind = node?.data?.kind;
  return NODE_THICKNESS[kind] ?? NODE_THICKNESS.object;
}

/**
 * Computes the 3D world-space position corresponding to the top or bottom
 * edge center of a billboarded node card rendered at `renderedScale`.
 * Offsetting along the camera's `up` axis keeps depth and horizontal position
 * identical to the node center so links and drop-lines stay flush with the
 * card border at any zoom level or camera angle.
 */
export function computeNodeAnchor3D(
  node,
  pos,
  projected,
  basis,
  renderedScale,
  edge = "bottom",
) {
  const sign = edge === "top" ? 1 : -1;
  if (!projected?.visible || !(projected.scale > 0)) {
    return {
      x: pos.x,
      y: pos.y + sign * (node.height / 2),
      z: pos.z,
    };
  }
  const effectiveHalfH = (node.height / 2) * (renderedScale / projected.scale);
  return {
    x: pos.x + basis.up.x * effectiveHalfH * sign,
    y: pos.y + basis.up.y * effectiveHalfH * sign,
    z: pos.z + basis.up.z * effectiveHalfH * sign,
  };
}

/**
 * Computes screen-space corner coordinates for a node's extruded 3D slab
 * aligned with its billboarded front face. Combines perspective parallax,
 * camera yaw/orbit angle, and camera pitch so every node reads with real
 * thickness from any viewing angle while keeping card text razor sharp.
 */
export function computeNodeSlab(node, projected, camera, viewport, scale) {
  const thickness = getNodeThickness(node);
  const hw = (node.width * scale) / 2;
  const hh = (node.height * scale) / 2;
  const basePx = thickness * scale;

  const halfW = Math.max(1, viewport.width / 2);
  const halfH = Math.max(1, viewport.height / 2);
  const perspX = -((projected.x - halfW) / halfW) * 0.42;
  const perspY = -((projected.y - halfH) / halfH) * 0.24;

  const yawSource =
    (node.ringRadius ?? 0) > 0
      ? (node.angle ?? 0) - camera.yaw
      : camera.yaw;
  const yawBias = Math.sin(yawSource) * 0.68;
  const pitchBias = -Math.sin(camera.pitch) * 0.92;

  const dirX = clamp(perspX + yawBias, -0.95, 0.95);
  const dirY = clamp(perspY + pitchBias, -0.98, 0.98);

  const bx = projected.x + dirX * basePx;
  const by = projected.y + dirY * basePx;

  const taper = 1 - Math.min(0.12, (thickness / Math.max(200, projected.depth)) * 0.85);
  const bw = hw * taper;
  const bh = hh * taper;

  const fTL = { x: projected.x - hw, y: projected.y - hh };
  const fTR = { x: projected.x + hw, y: projected.y - hh };
  const fBR = { x: projected.x + hw, y: projected.y + hh };
  const fBL = { x: projected.x - hw, y: projected.y + hh };

  const bTL = { x: bx - bw, y: by - bh };
  const bTR = { x: bx + bw, y: by - bh };
  const bBR = { x: bx + bw, y: by + bh };
  const bBL = { x: bx - bw, y: by + bh };

  return {
    thickness,
    front: { tl: fTL, tr: fTR, br: fBR, bl: fBL },
    back: { tl: bTL, tr: bTR, br: bBR, bl: bBL },
    showTop: bTL.y < fTL.y - 0.25,
    showBottom: bBL.y > fBL.y + 0.25,
    showLeft: bTL.x < fTL.x - 0.25,
    showRight: bTR.x > fTR.x + 0.25,
  };
}
