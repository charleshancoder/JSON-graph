import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_CAMERA,
  computeCameraBasis,
  computeNodeSlab,
  fitCameraToBounds,
  getNodeThickness,
  interpolateCamera,
  layoutJsonGraph3D,
  orbitCamera,
  panCamera,
  projectPoint3D,
  zoomCamera,
} from "../src/jsonGraph3D.js";

test("lays out a JSON hierarchy in three dimensions", () => {
  const layout = layoutJsonGraph3D({
    name: "A",
    profile: { city: "Wellington", active: true },
  });

  assert.equal(layout.nodes.length, 2);
  assert.ok(layout.nodes.some((node) => node.depth === 0));
  assert.ok(layout.nodes.some((node) => node.depth === 1));
  assert.ok(layout.edges.length >= 1);
  assert.ok(layout.bounds.radius > 0);
  assert.ok(layout.levels.length >= 2);
  assert.notEqual(layout.nodes[0].z, undefined);
});

test("projects world points into a visible viewport", () => {
  const camera = fitCameraToBounds(
    {
      center: { x: 0, y: 0, z: 0 },
      radius: 500,
    },
    800,
    600,
  );
  const basis = computeCameraBasis(camera);
  const projected = projectPoint3D(
    { x: 0, y: 0, z: 0 },
    camera,
    { width: 800, height: 600 },
    basis,
  );

  assert.equal(projected.visible, true);
  assert.equal(projected.x, 400);
  assert.ok(Math.abs(projected.y - 300) < 0.001);
  assert.ok(projected.scale > 0);
});

test("fits, orbits, zooms, pans, and interpolates the 3D camera", () => {
  const fit = fitCameraToBounds(
    {
      center: { x: 10, y: -20, z: 30 },
      radius: 600,
    },
    1000,
    700,
  );

  assert.deepEqual(fit.target, { x: 10, y: -20, z: 30 });
  assert.ok(fit.distance >= 260);
  assert.ok(fit.distance <= 9000);

  const orbited = orbitCamera(fit, 0.25, 0.1);
  assert.equal(orbited.yaw, fit.yaw + 0.25);
  assert.equal(orbited.pitch, fit.pitch + 0.1);

  const zoomedIn = zoomCamera(fit, 0.5);
  const zoomedOut = zoomCamera(fit, 2);
  assert.ok(zoomedIn.distance < fit.distance);
  assert.ok(zoomedOut.distance > fit.distance);

  const panned = panCamera(fit, 20, -10, { width: 1000, height: 700 });
  assert.notDeepEqual(panned.target, fit.target);

  const midpoint = interpolateCamera(DEFAULT_CAMERA, fit, 0.5);
  assert.ok(Number.isFinite(midpoint.distance));
  assert.deepEqual(Object.keys(midpoint.target).sort(), ["x", "y", "z"]);
});

test("computes extruded 3D node slabs reacting to camera angle", () => {
  const layout = layoutJsonGraph3D({
    name: "Root",
    items: [{ id: 1 }],
  });
  const root = layout.nodes.find((node) => node.depth === 0);
  const child = layout.nodes.find((node) => node.depth > 0);
  assert.ok(root && child);
  assert.ok(getNodeThickness(root) > getNodeThickness(child));

  const viewport = { width: 1000, height: 700 };
  const projected = { x: 500, y: 350, scale: 0.75, depth: 900, visible: true };

  const above = computeNodeSlab(root, projected, { yaw: 0.5, pitch: 0.4 }, viewport, 0.75);
  assert.equal(above.showTop, true);
  assert.equal(above.showBottom, false);
  assert.equal(above.showRight, true);

  const below = computeNodeSlab(root, projected, { yaw: -0.5, pitch: -0.4 }, viewport, 0.75);
  assert.equal(below.showBottom, true);
  assert.equal(below.showTop, false);
  assert.equal(below.showLeft, true);

  // Back face tapers slightly smaller than front face for perspective depth
  const frontWidth = above.front.tr.x - above.front.tl.x;
  const backWidth = above.back.tr.x - above.back.tl.x;
  assert.ok(backWidth < frontWidth);
});
