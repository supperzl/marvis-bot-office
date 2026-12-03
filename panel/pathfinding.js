export const WALK_SPEED_MIN = 55;
export const WALK_SPEED_MAX = 65;
export const WALK_SPEED = 55;
export const WALK_FPS = 21;
export const WALK_VERTICAL_FPS = 12;
export const MIN_SEGMENT_LENGTH = 3;
export const MIN_SEGMENT_DURATION_MS = 30;
export const WALKER_FOOT_BOUNDS = Object.freeze({ halfW: 10, topOffset: 14, bottomOffset: 20 });

function point(x, y) { return { x: Math.round(x), y: Math.round(y) }; }
function key(pointLike) { return `${Math.round(pointLike.x)},${Math.round(pointLike.y)}`; }
function orthogonal(a, b) { return a.x === b.x || a.y === b.y; }
function segLength(a, b) { return Math.abs(b.x - a.x) + Math.abs(b.y - a.y); }
function collinear(a, b, c) { return (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y); }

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
  const distance = path.slice(1).reduce((sum, node, index) => sum + segLength(path[index], node), 0);
  graph.edges[from].push({ to, path, distance });
  graph.edges[to].push({ to: from, path: [...path].reverse(), distance });
}

function connectVerticalSpine(graph, entries) {
  const sorted = [...entries].sort((a, b) => (a.y - b.y) || (a.priority - b.priority) || a.name.localeCompare(b.name));
  let anchor = null;
  for (const entry of sorted) {
    if (anchor && anchor.y === entry.y) {
      addEdge(graph, entry.name, anchor.name);
      continue;
    }
    if (anchor) addEdge(graph, anchor.name, entry.name);
    anchor = entry;
  }
}

function addWide(layout, graph) {
  const { decision, lounge, restroom, extra } = layout.rooms;
  const h = layout.hall;
  const lng = layout.fixtures.lounge;
  const smk = layout.fixtures.smoking;
  const wsh = layout.fixtures.washroom;

  Object.assign(graph.nodes, {
    hall_top: point(h.x, h.top),
    hall_mid: point(h.x, h.mid),
    hall_bot: point(h.x, h.bot),
    door_decision: point(decision.x + decision.w, h.top),
    decision_hub: point(decision.x + decision.w - 42, h.top),
    door_lounge: point(lounge.x + lounge.w, h.mid),
    lounge_hub: point(lng.spineX, h.mid),
    coffee: point(lng.coffeeNode.x, lng.coffeeNode.y),
    treadmill: point(lng.treadmillSlot.x, lng.treadmillSlot.y),
    sofa_front: point(lng.spineX, lng.sofaApproachY ?? Math.round(lng.sofa.y + lng.sofa.h + 6)),
    door_smoking: point(lng.spineX, lounge.y + lounge.h),
    smoking_hub: point(lng.spineX, smk.hub.y),
    door_restroom: point(restroom.x + restroom.w, h.bot),
    restroom_hub: point(wsh.hub.x, h.bot),
  });
  addEdge(graph, "hall_top", "door_decision");
  addEdge(graph, "door_decision", "decision_hub");
  addEdge(graph, "hall_mid", "door_lounge");
  addEdge(graph, "door_lounge", "lounge_hub");
  addEdge(graph, "lounge_hub", "coffee", [point(lng.spineX, lng.coffeeNode.y)]);
  addEdge(graph, "lounge_hub", "treadmill", [point(lng.treadmillSlot.x, h.mid)]);
  addEdge(graph, "lounge_hub", "sofa_front");
  addEdge(graph, "sofa_front", "door_smoking");
  addEdge(graph, "door_smoking", "smoking_hub");
  addEdge(graph, "hall_bot", "door_restroom");
  addEdge(graph, "door_restroom", "restroom_hub");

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
    const entry = desk.seatEntry || desk;
    graph.nodes[desk.id] = point(entry.x, entry.y);
    graph.nodes[`${desk.id}:front`] = point(desk.front.x, desk.front.y);
    graph.nodes[`${desk.id}:side`] = point(desk.side.x, desk.side.y);
    graph.nodes[`${desk.id}:hall`] = point(h.x, desk.side.y);
    addEdge(graph, desk.id, `${desk.id}:front`);
    addEdge(graph, `${desk.id}:front`, `${desk.id}:side`);
    addEdge(graph, `${desk.id}:side`, `${desk.id}:hall`);
    spineEntries.push({ name: `${desk.id}:hall`, y: graph.nodes[`${desk.id}:hall`].y, priority: 1 });
  }
  connectVerticalSpine(graph, spineEntries);
  graph.forbidden = [restroom];
  graph.deskTableRects = layout.obstacles?.deskTables || (layout.desks || []).map((d) => d.tableRect).filter(Boolean);
  graph.officeObstacles = layout.obstacles?.office || [];
  graph.decisionObstacles = layout.obstacles?.decision || [];
  graph.loungeObstacles = layout.obstacles?.lounge || [];
  graph.smokingObstacles = layout.obstacles?.smoking || [];
  graph.washroomObstacles = layout.obstacles?.washroom || [];
}

function addNarrow(layout, graph) {
  const { decision, lounge, restroom, office } = layout.rooms;
  const cx = layout.hall.x;
  const dec = layout.fixtures.decision;
  const lng = layout.fixtures.lounge;
  const smk = layout.fixtures.smoking;
  const wsh = layout.fixtures.washroom;

  Object.assign(graph.nodes, {
    decision_hub: point(cx, dec.channelY),
    door_dec_studio: point(cx, decision.y + decision.h),
    studio_center_aisle: point(cx, office.y + 36),
    door_studio_lounge: point(cx, office.y + office.h),
    lounge_hub: point(cx, lng.loungeDoorY),
    coffee: point(lng.coffeeNode.x, lng.coffeeNode.y),
    treadmill: point(lng.treadmillSlot.x, lng.treadmillSlot.y),
    door_lounge_smoking: point(smk.hub.x, lounge.y + lounge.h),
    smoking_hub: point(smk.hub.x, smk.hub.y),
    door_lounge_restroom: point(wsh.doorX, lounge.y + lounge.h),
    restroom_hub: point(wsh.doorX, wsh.hub.y),
  });
  addEdge(graph, "decision_hub", "door_dec_studio");
  addEdge(graph, "door_studio_lounge", "lounge_hub");
  addEdge(graph, "lounge_hub", "coffee", [point(lng.coffeeNode.x, lng.loungeDoorY)]);
  addEdge(graph, "lounge_hub", "treadmill", [point(lng.treadmillSlot.x, lng.loungeDoorY)]);
  addEdge(graph, "lounge_hub", "door_lounge_smoking", [point(smk.hub.x, lng.loungeDoorY)]);
  addEdge(graph, "door_lounge_smoking", "smoking_hub");
  addEdge(graph, "lounge_hub", "door_lounge_restroom", [point(wsh.doorX, lng.loungeDoorY)]);
  addEdge(graph, "door_lounge_restroom", "restroom_hub");

  const spineEntries = [
    { name: "door_dec_studio", y: graph.nodes.door_dec_studio.y, priority: 0 },
    { name: "studio_center_aisle", y: graph.nodes.studio_center_aisle.y, priority: 0 },
    { name: "door_studio_lounge", y: graph.nodes.door_studio_lounge.y, priority: 0 },
  ];
  for (const desk of layout.desks) {
    const entry = desk.seatEntry || desk;
    graph.nodes[desk.id] = point(entry.x, entry.y);
    graph.nodes[`${desk.id}:front`] = point(desk.front.x, desk.front.y);
    graph.nodes[`${desk.id}:side`] = point(desk.side.x, desk.side.y);
    graph.nodes[`${desk.id}:aisle`] = point(cx, desk.side.y);
    addEdge(graph, desk.id, `${desk.id}:front`);
    addEdge(graph, `${desk.id}:front`, `${desk.id}:side`);
    addEdge(graph, `${desk.id}:side`, `${desk.id}:aisle`);
    spineEntries.push({ name: `${desk.id}:aisle`, y: graph.nodes[`${desk.id}:aisle`].y, priority: 1 });
  }
  connectVerticalSpine(graph, spineEntries);
  graph.forbidden = [restroom];
  graph.deskTableRects = layout.obstacles?.deskTables || (layout.desks || []).map((d) => d.tableRect).filter(Boolean);
  graph.officeObstacles = layout.obstacles?.office || [];
  graph.decisionObstacles = layout.obstacles?.decision || [];
  graph.loungeObstacles = layout.obstacles?.lounge || [];
  graph.smokingObstacles = layout.obstacles?.smoking || [];
  graph.washroomObstacles = layout.obstacles?.washroom || [];
}

export function doorwayGraph(layout) {
  const graph = {
    layout,
    nodes: {},
    edges: {},
    walls: [],
    forbidden: [],
    deskTableRects: [],
    officeObstacles: [],
    decisionObstacles: [],
    loungeObstacles: [],
    washroomObstacles: [],
    smokingObstacles: [],
  };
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

function cleanOrthogonalPoints(points, preserveKeys) {
  let pts = points.map((p) => point(p.x, p.y));
  let changed = true;
  while (changed) {
    changed = false;
    const deduped = [];
    for (const pt of pts) {
      if (!deduped.length || key(pt) !== key(deduped.at(-1))) deduped.push(pt);
      else changed = true;
    }
    pts = deduped;
    if (pts.length >= 3) {
      const merged = [pts[0]];
      for (let i = 1; i < pts.length - 1; i += 1) {
        if (collinear(merged.at(-1), pts[i], pts[i + 1]) && !preserveKeys.has(key(pts[i]))) {
          changed = true;
          continue;
        }
        merged.push(pts[i]);
      }
      merged.push(pts.at(-1));
      pts = merged;
    }
  }
  return pts;
}

function isSubpathSafe(pts, isBlocked) {
  if (!isBlocked) return true;
  for (let i = 1; i < pts.length; i += 1) {
    if (key(pts[i - 1]) === key(pts[i])) continue;
    if (!orthogonal(pts[i - 1], pts[i]) || isBlocked(pts[i - 1], pts[i])) return false;
  }
  return true;
}

export function compactPath(rawPath, { minSegment = MIN_SEGMENT_LENGTH, preserve = null, isBlocked = null } = {}) {
  if (!Array.isArray(rawPath) || !rawPath.length) return [];
  const preserveKeys = new Set();
  if (preserve) for (const pt of preserve) if (pt) preserveKeys.add(key(pt));
  let pts = cleanOrthogonalPoints(rawPath, preserveKeys);
  if (pts.length <= 1) return pts;

  for (let pass = 0; pass < 16; pass += 1) {
    if (pts.length === 2 && segLength(pts[0], pts[1]) < minSegment) {
      return [pts[1]];
    }
    let fixed = false;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = segLength(a, b);
      if (len >= minSegment) continue;
      const horiz = a.y === b.y;

      // Option A: shift p[i-1] and p[i] onto b's coordinate so a->b collapses into p[i-2]->p[i-1].
      if (
        i >= 2 &&
        !preserveKeys.has(key(pts[i - 1])) &&
        !preserveKeys.has(key(a))
      ) {
        const candidatePrev = horiz ? { x: b.x, y: pts[i - 1].y } : { x: pts[i - 1].x, y: b.y };
        if (segLength(pts[i - 2], candidatePrev) >= minSegment) {
          const trial = pts.map((p, idx) => (idx === i - 1 ? candidatePrev : idx === i ? { ...b } : p));
          if (isSubpathSafe(trial, isBlocked)) {
            pts = trial;
            fixed = true;
            break;
          }
        }
      }

      // Option B: shift p[i+1] and p[i+2] onto a's coordinate so a->b collapses into p[i+2]->p[i+3].
      if (
        i + 3 < pts.length &&
        !preserveKeys.has(key(b)) &&
        !preserveKeys.has(key(pts[i + 2]))
      ) {
        const candidateNext = horiz ? { x: a.x, y: pts[i + 2].y } : { x: pts[i + 2].x, y: a.y };
        if (segLength(candidateNext, pts[i + 3]) >= minSegment) {
          const trial = pts.map((p, idx) => (idx === i + 1 ? { ...a } : idx === i + 2 ? candidateNext : p));
          if (isSubpathSafe(trial, isBlocked)) {
            pts = trial;
            fixed = true;
            break;
          }
        }
      }

      // Option C: 3-point L or leading micro-offset against a preserved doorway waypoint.
      if (i === 0 && pts.length >= 3 && segLength(b, pts[2]) >= minSegment && !preserveKeys.has(key(a))) {
        const trial = pts.slice(1);
        if (isSubpathSafe(trial, isBlocked)) {
          pts = trial;
          fixed = true;
          break;
        }
      }
      if (pts.length === 3) {
        if (i === 1 && segLength(pts[0], a) >= minSegment && !preserveKeys.has(key(a))) {
          const snappedStart = horiz ? { x: b.x, y: pts[0].y } : { x: pts[0].x, y: b.y };
          const trial = [snappedStart, b];
          if (segLength(snappedStart, b) >= minSegment && isSubpathSafe(trial, isBlocked)) {
            pts = trial;
            fixed = true;
            break;
          }
        }
      }
    }
    pts = cleanOrthogonalPoints(pts, preserveKeys);
    if (!fixed) break;
  }
  return pts;
}

function doorwayPoints(graph) {
  const out = [];
  for (const [name, node] of Object.entries(graph?.nodes || {})) {
    if (name.startsWith("door_")) out.push(node);
  }
  return out;
}

function pointInRect(pt, rect) {
  return Boolean(rect && pt.x > rect.x && pt.x < rect.x + rect.w && pt.y > rect.y && pt.y < rect.y + rect.h);
}

function expandTableRectForFeet(rect) {
  return {
    x: rect.x - WALKER_FOOT_BOUNDS.halfW,
    y: rect.y - WALKER_FOOT_BOUNDS.bottomOffset,
    w: rect.w + WALKER_FOOT_BOUNDS.halfW * 2,
    h: rect.h + WALKER_FOOT_BOUNDS.bottomOffset,
  };
}

export function isSegmentBlocked(graph, a, b, { allowRestroom = false, checkFootClearance = true, includeRoomObstacles = true, ignoreDeskIds = null } = {}) {
  const p0 = point(a.x, a.y);
  const p1 = point(b.x, b.y);
  if (key(p0) === key(p1)) return false;
  if (!orthogonal(p0, p1)) return true;
  const seg = [p0, p1];
  if ((graph?.walls || []).some(([wa, wb]) => segmentIntersects(p0, p1, wa, wb))) return true;
  for (const rect of graph?.deskTableRects || []) {
    if (ignoreDeskIds?.has(rect.deskId)) continue;
    if (intersectsRect(seg, rect)) return true;
    if (checkFootClearance && intersectsRect(seg, expandTableRectForFeet(rect))) return true;
  }
  if (!allowRestroom) {
    for (const forb of graph?.forbidden || []) {
      if (intersectsRect(seg, forb)) return true;
    }
  }
  if (includeRoomObstacles) {
    for (const list of [graph?.officeObstacles, graph?.decisionObstacles, graph?.loungeObstacles, graph?.smokingObstacles, graph?.washroomObstacles]) {
      for (const obs of list || []) {
        if (intersectsRect(seg, obs)) return true;
      }
    }
  }
  return false;
}

function connectorCandidates(from, to, preferredFirst = "horizontal") {
  const a = point(from.x, from.y);
  const b = point(to.x, to.y);
  if (key(a) === key(b)) return [[a]];
  if (orthogonal(a, b)) return [[a, b]];
  const horizFirst = [a, point(b.x, a.y), b];
  const vertFirst = [a, point(a.x, b.y), b];
  return preferredFirst === "vertical" ? [vertFirst, horizFirst] : [horizFirst, vertFirst];
}

function candidateBlocked(graph, pts, opts) {
  for (let i = 1; i < pts.length; i += 1) {
    if (isSegmentBlocked(graph, pts[i - 1], pts[i], opts)) return true;
  }
  return false;
}

function safeOrthogonalConnect(graph, from, to, { allowRestroom = false, preferredFirst = "horizontal" } = {}) {
  const candidates = connectorCandidates(from, to, preferredFirst);
  for (const cand of candidates) {
    if (!candidateBlocked(graph, cand, { allowRestroom, checkFootClearance: true, includeRoomObstacles: true })) return cand;
  }
  for (const cand of candidates) {
    if (!candidateBlocked(graph, cand, { allowRestroom, checkFootClearance: false, includeRoomObstacles: true })) return cand;
  }
  return null;
}

function isDeskTerminalName(name) {
  return /^desk:\d+$/.test(name);
}

function isRestroomNodeName(name) {
  return name === "restroom_hub" || name === "door_restroom" || name === "door_lounge_restroom";
}

export function nearestReachableNode(graph, pt, { allowDeskIds = null, targetNode = null, excludeNodes = null, allowRestroom = false } = {}) {
  if (!graph?.nodes || !pt) return null;
  const start = point(pt.x, pt.y);
  const allowedDesks = new Set(allowDeskIds || []);
  const excluded = excludeNodes instanceof Set ? excludeNodes : new Set(excludeNodes || []);
  const inForbidden = (graph.forbidden || []).some((rect) => pointInRect(start, rect));
  const effectiveAllowRestroom = Boolean(allowRestroom || targetNode === "restroom_hub" || inForbidden);

  const searchPass = (blockOpts) => {
    let best = null;
    for (const [name, node] of Object.entries(graph.nodes)) {
      if (excluded.has(name)) continue;
      if (isDeskTerminalName(name) && !allowedDesks.has(name)) continue;
      if (!effectiveAllowRestroom && isRestroomNodeName(name)) continue;
      for (const cand of connectorCandidates(start, node, "horizontal")) {
        if (candidateBlocked(graph, cand, { ...blockOpts, allowRestroom: effectiveAllowRestroom })) continue;
        const dist = segLength(start, node);
        const penalty = isDeskTerminalName(name) ? 1 : 0;
        const bends = Math.max(0, cand.length - 2);
        if (
          !best ||
          dist < best.dist - 0.5 ||
          (Math.abs(dist - best.dist) <= 0.5 && (penalty < best.penalty || (penalty === best.penalty && (bends < best.bends || (bends === best.bends && name < best.name)))))
        ) {
          best = { name, dist, penalty, bends };
        }
      }
    }
    return best?.name || null;
  };

  return (
    searchPass({ checkFootClearance: true, includeRoomObstacles: true }) ||
    searchPass({ checkFootClearance: false, includeRoomObstacles: true }) ||
    searchPass({ checkFootClearance: false, includeRoomObstacles: false })
  );
}

export function routeToPoint(graph, fromPoint, fromNode, toNode, toPoint) {
  if (!graph?.nodes?.[fromNode] || !graph?.nodes?.[toNode]) return null;
  const start = point(fromPoint.x, fromPoint.y);
  const end = point(toPoint.x, toPoint.y);
  const preserve = doorwayPoints(graph);
  const allowRestroom = Boolean(
    fromNode === "restroom_hub" ||
    toNode === "restroom_hub" ||
    (graph.forbidden || []).some((rect) => pointInRect(start, rect) || pointInRect(end, rect)),
  );
  const isBlocked = (a, b) => isSegmentBlocked(graph, a, b, { allowRestroom });

  if (fromNode === toNode) {
    const direct = safeOrthogonalConnect(graph, start, end, { allowRestroom, preferredFirst: "horizontal" });
    if (direct) return compactPath(direct, { minSegment: MIN_SEGMENT_LENGTH, preserve, isBlocked });
    const entry = safeOrthogonalConnect(graph, start, graph.nodes[fromNode], { allowRestroom, preferredFirst: "horizontal" });
    const exit = safeOrthogonalConnect(graph, graph.nodes[toNode], end, { allowRestroom, preferredFirst: "vertical" });
    if (entry && exit) {
      return compactPath([...entry, ...exit.slice(1)], { minSegment: MIN_SEGMENT_LENGTH, preserve, isBlocked });
    }
    const altFrom = nearestReachableNode(graph, start, { allowDeskIds: [fromNode], targetNode: toNode, allowRestroom });
    if (altFrom) {
      const core = shortestPath(graph, altFrom, toNode);
      if (core?.length) {
        const sConn = safeOrthogonalConnect(graph, start, core[0], { allowRestroom, preferredFirst: "horizontal" });
        const eConn = safeOrthogonalConnect(graph, core.at(-1), end, { allowRestroom, preferredFirst: "vertical" });
        if (sConn && eConn) {
          return compactPath([...sConn, ...core.slice(1), ...eConn.slice(1)], { minSegment: MIN_SEGMENT_LENGTH, preserve, isBlocked });
        }
      }
    }
    const fallback = [start];
    appendOrthogonal(fallback, end, true);
    return compactPath(fallback, { minSegment: MIN_SEGMENT_LENGTH, preserve, isBlocked });
  }

  let effectiveFrom = fromNode;
  let startConn = safeOrthogonalConnect(graph, start, graph.nodes[effectiveFrom], { allowRestroom, preferredFirst: "horizontal" });
  if (!startConn) {
    const reachableFrom = nearestReachableNode(graph, start, { allowDeskIds: [fromNode], targetNode: toNode, allowRestroom });
    if (reachableFrom) {
      effectiveFrom = reachableFrom;
      startConn = safeOrthogonalConnect(graph, start, graph.nodes[effectiveFrom], { allowRestroom, preferredFirst: "horizontal" });
    }
  }

  let effectiveTo = toNode;
  let endConn = safeOrthogonalConnect(graph, graph.nodes[effectiveTo], end, { allowRestroom, preferredFirst: "vertical" });
  if (!endConn) {
    const reachableTo = nearestReachableNode(graph, end, { allowDeskIds: [toNode], targetNode: toNode, allowRestroom });
    if (reachableTo) {
      effectiveTo = reachableTo;
      endConn = safeOrthogonalConnect(graph, graph.nodes[effectiveTo], end, { allowRestroom, preferredFirst: "vertical" });
    }
  }

  const core = shortestPath(graph, effectiveFrom, effectiveTo);
  if (!core?.length) return null;
  const path = [...(startConn || [start])];
  for (let index = 1; index < core.length; index += 1) appendOrthogonal(path, core[index], false);
  if (endConn) {
    for (let index = 1; index < endConn.length; index += 1) appendOrthogonal(path, endConn[index], false);
  } else {
    appendOrthogonal(path, end, false);
  }
  return compactPath(path, { minSegment: MIN_SEGMENT_LENGTH, preserve, isBlocked });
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

export function easeInOutQuad(t) {
  const u = Math.max(0, Math.min(1, Number(t) || 0));
  return u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2;
}

function inverseEaseInOutQuad(progress) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  return p < 0.5 ? Math.sqrt(p / 2) : 1 - Math.sqrt((1 - p) / 2);
}

export function facingForDelta(dx, previousFacing = 1) {
  const fallback = previousFacing === -1 ? -1 : 1;
  if (dx > 0.5) return -1;
  if (dx < -0.5) return 1;
  return fallback;
}

export function walkDirectionFor(dx = 0, dy = 0, previousFacing = 1) {
  const prev = previousFacing === -1 ? -1 : 1;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (ady > adx && dy < -0.5) return { state: "walk_up", facing: 1 };
  if (ady > adx && dy > 0.5) return { state: "walk_down", facing: 1 };
  if (adx >= ady && dx < -0.5) return { state: "walk", facing: 1 };
  if (adx >= ady && dx > 0.5) return { state: "walk", facing: -1 };
  return { state: "walk", facing: prev };
}

export function travelPlan(path, speed = WALK_SPEED, initialFacing = 1) {
  const safeSpeed = Math.max(WALK_SPEED_MIN, Math.min(WALK_SPEED_MAX, speed));
  const rawSegments = [];
  for (let index = 1; index < (path || []).length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.abs(dx) + Math.abs(dy);
    if (length > 0) rawSegments.push({ from, to, dx, dy, length });
  }

  let carryFacing = initialFacing === -1 ? -1 : 1;
  if (rawSegments.length && Math.abs(rawSegments[0].dx) <= 0.5) {
    const firstHorizontal = rawSegments.find((seg) => Math.abs(seg.dx) > 0.5);
    if (firstHorizontal) carryFacing = facingForDelta(firstHorizontal.dx, carryFacing);
  }

  const totalLength = rawSegments.reduce((sum, seg) => sum + seg.length, 0);
  let cursorDist = 0;
  const segments = rawSegments.map((seg) => {
    carryFacing = facingForDelta(seg.dx, carryFacing);
    const startDist = cursorDist;
    const endDist = cursorDist + seg.length;
    cursorDist = endDist;
    return {
      from: seg.from,
      to: seg.to,
      length: seg.length,
      startDist,
      endDist,
      duration: Math.max(MIN_SEGMENT_DURATION_MS, Math.round(seg.length / safeSpeed * 1000)),
      facing: carryFacing,
    };
  });
  const totalDuration = segments.reduce((sum, segment) => sum + segment.duration, 0);
  for (const segment of segments) {
    segment.startTime = totalLength > 0 ? inverseEaseInOutQuad(segment.startDist / totalLength) * totalDuration : 0;
    segment.endTime = totalLength > 0 ? inverseEaseInOutQuad(segment.endDist / totalLength) * totalDuration : totalDuration;
    segment.midTime = totalLength > 0 ? inverseEaseInOutQuad(((segment.startDist + segment.endDist) * 0.5) / totalLength) * totalDuration : totalDuration * 0.5;
  }
  return {
    speed: safeSpeed,
    fps: WALK_FPS,
    verticalFps: WALK_VERTICAL_FPS,
    easing: "quadraticInOut",
    totalLength,
    segments,
    duration: totalDuration,
  };
}

function directionFor(segment) {
  const dx = segment.to.x - segment.from.x;
  const dy = segment.to.y - segment.from.y;
  const length = Math.hypot(dx, dy);
  return { dx, dy, dir: length ? { x: dx / length, y: dy / length } : { x: 0, y: 0 }, facing: segment.facing };
}

export function positionAt(plan, elapsed) {
  if (!plan?.segments?.length) return null;
  const duration = Math.max(1, Number(plan.duration) || 0);
  const totalLength = Number.isFinite(plan.totalLength)
    ? plan.totalLength
    : plan.segments.reduce((sum, segment) => sum + segment.length, 0);
  const rawElapsed = Math.max(0, Number(elapsed) || 0);
  const t = Math.max(0, Math.min(1, rawElapsed / duration));
  if (t <= 0) {
    const first = plan.segments[0];
    return { ...point(first.from.x, first.from.y), ...directionFor(first) };
  }
  if (t >= 1) {
    const last = plan.segments.at(-1);
    return { ...point(last.to.x, last.to.y), ...directionFor(last) };
  }
  const traveled = easeInOutQuad(t) * totalLength;
  let active = plan.segments.at(-1);
  let cursor = 0;
  for (const segment of plan.segments) {
    const startDist = Number.isFinite(segment.startDist) ? segment.startDist : cursor;
    const endDist = Number.isFinite(segment.endDist) ? segment.endDist : startDist + segment.length;
    cursor = endDist;
    if (traveled <= endDist) {
      active = segment;
      break;
    }
  }
  const segStart = Number.isFinite(active.startDist)
    ? active.startDist
    : plan.segments.slice(0, plan.segments.indexOf(active)).reduce((sum, s) => sum + s.length, 0);
  const localProgress = active.length > 0 ? Math.max(0, Math.min(1, (traveled - segStart) / active.length)) : 1;
  const info = directionFor(active);
  return {
    x: active.from.x + info.dx * localProgress,
    y: active.from.y + info.dy * localProgress,
    ...info,
  };
}
