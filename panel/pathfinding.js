export const WALK_SPEED_MIN = 50;
export const WALK_SPEED_MAX = 58;
export const WALK_SPEED = 55;
export const WALK_FPS = 4.4;

function point(x, y) { return { x: Math.round(x), y: Math.round(y) }; }
function key(pointLike) { return `${Math.round(pointLike.x)},${Math.round(pointLike.y)}`; }
function orthogonal(a, b) { return a.x === b.x || a.y === b.y; }
function segmentIntersects(a, b, c, d) {
  if (a.x === b.x && c.y === d.y) return c.x <= a.x && a.x <= d.x && Math.min(a.y, b.y) <= c.y && c.y <= Math.max(a.y, b.y);
  if (a.y === b.y && c.x === d.x) return c.y <= a.y && a.y <= d.y && Math.min(a.x, b.x) <= c.x && c.x <= Math.max(a.x, b.x);
  if (a.x === b.x && c.x === d.x && a.x === c.x) return Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
  if (a.y === b.y && c.y === d.y && a.y === c.y) return Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
  return false;
}

function pieces(start, end, gaps) {
  const lo = Math.min(start, end); const hi = Math.max(start, end);
  const intervals = (gaps || []).map((gap) => [Math.max(lo, gap - 17), Math.min(hi, gap + 17)]).sort((a, b) => a[0] - b[0]);
  const out = []; let cursor = lo;
  for (const [from, to] of intervals) { if (from > cursor) out.push([cursor, from]); cursor = Math.max(cursor, to); }
  if (cursor < hi) out.push([cursor, hi]);
  return out;
}

function roomWalls(room, openings = {}) {
  if (!room) return [];
  const walls = [];
  for (const [from, to] of pieces(room.x, room.x + room.w, openings.top)) walls.push([point(from, room.y), point(to, room.y)]);
  for (const [from, to] of pieces(room.x, room.x + room.w, openings.bottom)) walls.push([point(from, room.y + room.h), point(to, room.y + room.h)]);
  for (const [from, to] of pieces(room.y, room.y + room.h, openings.left)) walls.push([point(room.x, from), point(room.x, to)]);
  for (const [from, to] of pieces(room.y, room.y + room.h, openings.right)) walls.push([point(room.x + room.w, from), point(room.x + room.w, to)]);
  return walls;
}

function solidWalls(layout, graph) {
  const { decision, lounge, smoking, restroom, extra } = layout.rooms;
  const washPartitions = (layout.fixtures?.washroom?.partitionWalls || []).map(([a, b]) => [point(a.x, a.y), point(b.x, b.y)]);
  if (layout.mode === "wide") return [
    ...roomWalls(decision, { right: [graph.nodes.door_decision.y] }),
    ...roomWalls(lounge, { right: [graph.nodes.door_lounge.y], bottom: [graph.nodes.door_smoking.x] }),
    ...roomWalls(smoking, { top: [graph.nodes.door_smoking.x] }),
    ...roomWalls(restroom, { right: [graph.nodes.door_restroom.y] }),
    ...(extra ? roomWalls(extra, { right: [graph.nodes.door_extra.y] }) : []),
    ...washPartitions,
  ];
  return [
    ...roomWalls(decision, { bottom: [graph.nodes.door_dec_studio.x] }),
    ...roomWalls(layout.rooms.office, { top: [graph.nodes.door_dec_studio.x], bottom: [graph.nodes.door_studio_lounge.x] }),
    ...roomWalls(lounge, { top: [graph.nodes.door_studio_lounge.x], bottom: [graph.nodes.door_lounge_smoking.x, graph.nodes.door_lounge_restroom.x] }),
    ...roomWalls(smoking, { top: [graph.nodes.door_lounge_smoking.x] }),
    ...roomWalls(restroom, { top: [graph.nodes.door_lounge_restroom.x] }),
    ...washPartitions,
  ];
}

function addEdge(graph, from, to, via = []) {
  const path = [graph.nodes[from], ...via, graph.nodes[to]];
  for (let index = 1; index < path.length; index += 1) if (!orthogonal(path[index - 1], path[index])) throw new Error(`non-orthogonal edge ${from} -> ${to}`);
  graph.edges[from] ||= []; graph.edges[to] ||= [];
  const distance = path.slice(1).reduce((sum, node, index) => sum + Math.abs(node.x - path[index].x) + Math.abs(node.y - path[index].y), 0);
  graph.edges[from].push({ to, path, distance });
  graph.edges[to].push({ to: from, path: [...path].reverse(), distance });
}

function addWide(layout, graph) {
  const { decision, lounge, smoking, restroom, extra } = layout.rooms;
  const h = layout.hall;
  const washHub = layout.fixtures?.washroom?.hub || point(restroom.x + restroom.w - 44, h.bot);
  Object.assign(graph.nodes, {
    hall_top: point(h.x, h.top), hall_mid: point(h.x, h.mid), hall_bot: point(h.x, h.bot),
    door_decision: point(decision.x + decision.w, h.top), decision_hub: point(decision.x + decision.w - 50, h.top),
    door_lounge: point(lounge.x + lounge.w, h.mid), lounge_hub: point(lounge.x + lounge.w - 56, h.mid),
    coffee: point(lounge.x + 76, lounge.y + 148), treadmill: point(lounge.x + lounge.w - 76, lounge.y + lounge.h - 62),
    door_smoking: point(smoking.x + smoking.w - 42, lounge.y + lounge.h), smoking_hub: point(smoking.x + smoking.w - 42, smoking.y + 42),
    door_restroom: point(restroom.x + restroom.w, h.bot), restroom_hub: point(washHub.x, h.bot),
  });
  addEdge(graph, "hall_top", "door_decision"); addEdge(graph, "door_decision", "decision_hub");
  addEdge(graph, "hall_mid", "door_lounge"); addEdge(graph, "door_lounge", "lounge_hub");
  addEdge(graph, "lounge_hub", "coffee", [point(graph.nodes.lounge_hub.x, graph.nodes.coffee.y)]);
  addEdge(graph, "lounge_hub", "treadmill", [point(graph.nodes.lounge_hub.x, graph.nodes.treadmill.y)]);
  addEdge(graph, "lounge_hub", "door_smoking", [point(graph.nodes.door_smoking.x, graph.nodes.lounge_hub.y)]);
  addEdge(graph, "door_smoking", "smoking_hub");
  addEdge(graph, "hall_bot", "door_restroom"); addEdge(graph, "door_restroom", "restroom_hub");

  const spineEntries = [
    { name: "hall_top", y: graph.nodes.hall_top.y, priority: 0 },
    { name: "hall_mid", y: graph.nodes.hall_mid.y, priority: 0 },
    { name: "hall_bot", y: graph.nodes.hall_bot.y, priority: 0 },
  ];
  if (extra) {
    const extraY = h.extra ?? (extra.y + Math.round(extra.h * .5));
    graph.nodes.hall_extra = point(h.x, extraY);
    graph.nodes.door_extra = point(extra.x + extra.w, extraY);
    graph.nodes.extra_hub = point(extra.x + extra.w - 46, extraY);
    addEdge(graph, "hall_extra", "door_extra");
    addEdge(graph, "door_extra", "extra_hub");
    spineEntries.push({ name: "hall_extra", y: graph.nodes.hall_extra.y, priority: 0 });
  }
  for (const desk of layout.desks) {
    graph.nodes[desk.id] = point(desk.x, desk.y);
    graph.nodes[`${desk.id}:front`] = point(desk.front.x, desk.front.y);
    graph.nodes[`${desk.id}:side`] = point(desk.side.x, desk.side.y);
    graph.nodes[`${desk.id}:hall`] = point(h.x, desk.side.y);
    addEdge(graph, desk.id, `${desk.id}:front`);
    addEdge(graph, `${desk.id}:front`, `${desk.id}:side`);
    addEdge(graph, `${desk.id}:side`, `${desk.id}:hall`);
    spineEntries.push({ name: `${desk.id}:hall`, y: graph.nodes[`${desk.id}:hall`].y, priority: 1 });
  }
  spineEntries.sort((a, b) => (a.y - b.y) || (a.priority - b.priority) || a.name.localeCompare(b.name));
  let anchor = null;
  for (const entry of spineEntries) {
    if (anchor && anchor.y === entry.y) {
      addEdge(graph, entry.name, anchor.name);
      continue;
    }
    if (anchor) addEdge(graph, anchor.name, entry.name);
    anchor = entry;
  }
  graph.forbidden = [restroom];
  graph.washroomObstacles = layout.obstacles?.washroom || [];
  graph.smokingObstacles = layout.obstacles?.smoking || [];
}

function addNarrow(layout, graph) {
  const { decision, lounge, smoking, restroom, office } = layout.rooms;
  const cx = layout.hall.x;
  const washHub = layout.fixtures?.washroom?.hub || point(restroom.x + 42, restroom.y + 42);
  Object.assign(graph.nodes, {
    decision_hub: point(cx, decision.y + 98), door_dec_studio: point(cx, decision.y + decision.h), studio_center_aisle: point(cx, office.y + 42),
    door_studio_lounge: point(cx, office.y + office.h), lounge_hub: point(cx, lounge.y + 72),
    coffee: point(lounge.x + 70, lounge.y + 150), treadmill: point(lounge.x + lounge.w - 70, lounge.y + 150),
    door_lounge_smoking: point(smoking.x + smoking.w - 38, lounge.y + lounge.h), smoking_hub: point(smoking.x + smoking.w - 38, smoking.y + 42),
    door_lounge_restroom: point(restroom.x + 42, lounge.y + lounge.h), restroom_hub: point(restroom.x + 42, washHub.y),
  });
  addEdge(graph, "decision_hub", "door_dec_studio"); addEdge(graph, "door_dec_studio", "studio_center_aisle"); addEdge(graph, "studio_center_aisle", "door_studio_lounge"); addEdge(graph, "door_studio_lounge", "lounge_hub");
  addEdge(graph, "lounge_hub", "coffee", [point(graph.nodes.coffee.x, graph.nodes.lounge_hub.y)]);
  addEdge(graph, "lounge_hub", "treadmill", [point(graph.nodes.treadmill.x, graph.nodes.lounge_hub.y)]);
  addEdge(graph, "lounge_hub", "door_lounge_smoking", [point(graph.nodes.door_lounge_smoking.x, graph.nodes.lounge_hub.y)]); addEdge(graph, "door_lounge_smoking", "smoking_hub");
  addEdge(graph, "lounge_hub", "door_lounge_restroom", [point(graph.nodes.door_lounge_restroom.x, graph.nodes.lounge_hub.y)]); addEdge(graph, "door_lounge_restroom", "restroom_hub");
  for (const desk of layout.desks) {
    graph.nodes[desk.id] = point(desk.x, desk.y); graph.nodes[`${desk.id}:front`] = point(desk.front.x, desk.front.y); graph.nodes[`${desk.id}:side`] = point(desk.side.x, desk.front.y); graph.nodes[`${desk.id}:aisle`] = point(cx, desk.front.y);
    addEdge(graph, desk.id, `${desk.id}:front`); addEdge(graph, `${desk.id}:front`, `${desk.id}:side`); addEdge(graph, `${desk.id}:side`, `${desk.id}:aisle`); addEdge(graph, `${desk.id}:aisle`, "studio_center_aisle");
  }
  graph.forbidden = [restroom];
  graph.washroomObstacles = layout.obstacles?.washroom || [];
  graph.smokingObstacles = layout.obstacles?.smoking || [];
}

export function doorwayGraph(layout) {
  const graph = { layout, nodes: {}, edges: {}, walls: [], forbidden: [], washroomObstacles: [], smokingObstacles: [] };
  if (layout.mode === "wide") addWide(layout, graph); else addNarrow(layout, graph);
  graph.walls = solidWalls(layout, graph);
  return graph;
}

export function shortestPath(graph, from, to) {
  if (!graph.nodes[from] || !graph.nodes[to]) return null;
  if (from === to) return [graph.nodes[from]];
  const distances = new Map([[from, 0]]); const prev = new Map(); const pending = new Set(Object.keys(graph.nodes));
  while (pending.size) {
    let node = null;
    for (const candidate of pending) if (distances.has(candidate) && (!node || distances.get(candidate) < distances.get(node))) node = candidate;
    if (!node) break;
    pending.delete(node); if (node === to) break;
    for (const edge of graph.edges[node] || []) {
      if (!pending.has(edge.to)) continue;
      const next = distances.get(node) + edge.distance;
      if (next < (distances.get(edge.to) ?? Infinity)) { distances.set(edge.to, next); prev.set(edge.to, { from: node, edge }); }
    }
  }
  if (!distances.has(to)) return null;
  const parts = []; let cursor = to;
  while (cursor !== from) { const step = prev.get(cursor); if (!step) return null; parts.unshift(step.edge.path); cursor = step.from; }
  const flat = parts.flatMap((part, index) => (index ? part.slice(1) : part));
  return flat.filter((step, index) => index === 0 || key(step) !== key(flat[index - 1]));
}

function appendOrthogonal(points, next, horizontalFirst = false) {
  const dest = point(next.x, next.y);
  const prev = points.at(-1);
  if (!prev) { points.push(dest); return; }
  if (prev.x === dest.x && prev.y === dest.y) return;
  if (prev.x !== dest.x && prev.y !== dest.y) points.push(horizontalFirst ? point(dest.x, prev.y) : point(prev.x, dest.y));
  points.push(dest);
}

export function routeToPoint(graph, fromPoint, fromNode, toNode, toPoint) {
  if (!graph?.nodes?.[fromNode] || !graph?.nodes?.[toNode]) return null;
  const start = point(fromPoint.x, fromPoint.y);
  const end = point(toPoint.x, toPoint.y);
  if (fromNode === toNode) {
    const path = [start];
    appendOrthogonal(path, end, true);
    return path;
  }
  const core = shortestPath(graph, fromNode, toNode);
  if (!core?.length) return null;
  const path = [start];
  appendOrthogonal(path, core[0], true);
  for (let index = 1; index < core.length; index += 1) appendOrthogonal(path, core[index], false);
  appendOrthogonal(path, end, false);
  return path;
}

export function routeNodes(graph, path) {
  return Object.entries(graph.nodes).filter(([, node]) => (path || []).some((step) => key(node) === key(step))).map(([name]) => name);
}

export function isOrthogonalPath(path) { return Boolean(path?.length) && path.slice(1).every((node, index) => orthogonal(path[index], node)); }
export function hitsSolidWall(graph, path) { return (path || []).slice(1).some((node, index) => graph.walls.some(([a, b]) => segmentIntersects(path[index], node, a, b))); }
export function intersectsRect(path, rect) {
  if (!rect) return false;
  return (path || []).slice(1).some((node, index) => {
    const a = path[index], b = node;
    if (a.x === b.x) return a.x > rect.x && a.x < rect.x + rect.w && Math.max(Math.min(a.y, b.y), rect.y) < Math.min(Math.max(a.y, b.y), rect.y + rect.h);
    return a.y > rect.y && a.y < rect.y + rect.h && Math.max(Math.min(a.x, b.x), rect.x) < Math.min(Math.max(a.x, b.x), rect.x + rect.w);
  });
}

export function travelPlan(path, speed = WALK_SPEED) {
  const safeSpeed = Math.max(WALK_SPEED_MIN, Math.min(WALK_SPEED_MAX, speed));
  const segments = (path || []).slice(1).map((node, index) => {
    const from = path[index];
    const length = Math.abs(node.x - from.x) + Math.abs(node.y - from.y);
    return { from, to: node, length, duration: Math.max(180, Math.round(length / safeSpeed * 1000)) };
  }).filter((segment) => segment.length > 0);
  return { speed: safeSpeed, fps: WALK_FPS, segments, duration: segments.reduce((sum, segment) => sum + segment.duration, 0) };
}

export function facingForDelta(dx, previousFacing = 1) {
  const fallback = previousFacing === -1 ? -1 : 1;
  if (dx > 0.5) return -1;
  if (dx < -0.5) return 1;
  return fallback;
}

export function walkDirectionFor(dx = 0, dy = 0, previousFacing = 1) {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (ady > adx && dy < -0.5) return { state: "walk_up", facing: 1 };
  if (ady > adx && dy > 0.5) return { state: "walk_down", facing: 1 };
  if (adx >= ady && dx < -0.5) return { state: "walk", facing: 1 };
  if (adx >= ady && dx > 0.5) return { state: "walk", facing: -1 };
  return { state: "walk", facing: previousFacing === -1 ? -1 : 1 };
}

function directionFor(segment) {
  const dx = segment.to.x - segment.from.x;
  const dy = segment.to.y - segment.from.y;
  const length = Math.hypot(dx, dy);
  return { dx, dy, dir: length ? { x: dx / length, y: dy / length } : { x: 0, y: 0 } };
}

export function positionAt(plan, elapsed) {
  if (!plan?.segments?.length) return null;
  let remaining = Math.max(0, elapsed);
  for (const segment of plan.segments) {
    if (remaining <= segment.duration) {
      const linear = Math.max(0, Math.min(1, remaining / segment.duration));
      const eased = linear * linear * (3 - 2 * linear);
      const { dx, dy, dir } = directionFor(segment);
      return { ...point(segment.from.x + dx * eased, segment.from.y + dy * eased), dx, dy, dir };
    }
    remaining -= segment.duration;
  }
  const last = plan.segments.at(-1);
  return last ? { ...point(last.to.x, last.to.y), ...directionFor(last) } : null;
}
