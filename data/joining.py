"""Join mapped pieces that share a name into trails that are one unbroken line each."""
import heapq
import math
from collections import defaultdict


def dist(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111195


def length(line):
    return sum(dist(a, b) for a, b in zip(line, line[1:]))


def _edges(pieces):
    """Split pieces wherever they meet. A piece is a list of (node, lon, lat)."""
    use = defaultdict(int)
    for p in pieces:
        for i, r in enumerate(p):
            use[r[0]] += 2 if i in (0, len(p) - 1) else 1
    edges, seen = [], set()
    for k, p in enumerate(pieces):
        start = 0
        for j in range(1, len(p)):
            if use[p[j][0]] > 1 or j == len(p) - 1:
                part = p[start:j + 1]
                start = j
                ids = tuple(r[0] for r in part)
                if min(ids, ids[::-1]) in seen:
                    continue  # the same stretch mapped twice
                seen.add(min(ids, ids[::-1]))
                line = [(r[1], r[2]) for r in part]
                if (size := length(line)) > 0:
                    edges.append((ids[0], ids[-1], line, size, k))
    return edges


def _bridge(edges, reach):
    """Close small gaps, such as a road crossing, between a loose end and the nearest other piece."""
    groups = _connected(edges, range(len(edges)))
    if len(groups) < 2:
        return
    where, count, group = {}, defaultdict(int), {}
    for g, ids in enumerate(groups):
        for i in ids:
            a, b, line, *_ = edges[i]
            for n, p in ((a, line[0]), (b, line[-1])):
                where[n], group[n] = p, g
                count[n] += 1
    ends = [n for n in where if count[n] == 1]
    near = sorted((d, str(n), n, m) for n in ends for m in where
                  if group[n] != group[m] and abs(where[n][1] - where[m][1]) * 111195 < reach and (d := dist(where[n], where[m])) < reach)
    for d, _, n, m in near:
        a, b = group[n], group[m]
        if a != b and count[n] == 1:
            edges.append((n, m, [where[n], where[m]], d, None))
            count[n] += 1
            count[m] += 1
            for k in group:
                if group[k] == b:
                    group[k] = a


def _connected(edges, ids):
    at, left, out = defaultdict(list), set(ids), []
    for i in ids:
        at[edges[i][0]].append(i)
        at[edges[i][1]].append(i)
    while left:
        todo, group = [left.pop()], []
        while todo:
            i = todo.pop()
            group.append(i)
            for n in edges[i][:2]:
                for j in at[n]:
                    if j in left:
                        left.remove(j)
                        todo.append(j)
        out.append(sorted(group))
    return out


def _walk(edges, ids):
    """One line that uses every edge once (a plain path, a loop, or a loop on a stick), or None."""
    at = defaultdict(list)
    for i in ids:
        at[edges[i][0]].append(i)
        at[edges[i][1]].append(i)
    odd = [n for n, e in at.items() if len(e) % 2]
    if len(odd) > 2:
        return None
    start = min(odd, key=lambda n: len(at[n])) if odd else edges[ids[0]][0]
    stack, path, used = [(start, None)], [], set()
    while stack:
        node, via = stack[-1]
        while at[node] and at[node][-1] in used:
            at[node].pop()
        if at[node]:
            i = at[node].pop()
            used.add(i)
            stack.append((edges[i][1] if edges[i][0] == node else edges[i][0], i))
        else:
            path.append(stack.pop())
    line = []
    for (node, via), (following, _) in zip(path, path[1:]):
        a, _, pts, *_ = edges[via]
        pts = pts if a == node else pts[::-1]
        line += pts[1:] if line else pts
    return line


def _paths(edges, ids, start):
    """Shortest way from one node to all others: distances, and the node and edge each was reached by."""
    at = defaultdict(list)
    for i in ids:
        a, b, _, size, _ = edges[i]
        at[a].append((b, size, i))
        at[b].append((a, size, i))
    best, came, todo = {start: 0}, {}, [(0, start)]
    while todo:
        d, n = heapq.heappop(todo)
        if d > best[n]:
            continue
        for m, size, i in at[n]:
            if d + size < best.get(m, 1e18):
                best[m], came[m] = d + size, (n, i)
                heapq.heappush(todo, (d + size, m))
    return best, came


def _back(came, end):
    out = []
    while end in came:
        end, i = came[end]
        out.append(i)
    return out


def _out_and_back(edges, ids, most):
    """Walk side branches, such as the last climb to a summit, out and back again. None when that
    would repeat more than `most` metres, as in a whole network of paths."""
    count = defaultdict(int)
    for i in ids:
        count[edges[i][0]] += 1
        count[edges[i][1]] += 1
    odd = [n for n, c in count.items() if c % 2]
    if len(odd) > 24:
        return None
    ways = {n: _paths(edges, ids, n) for n in odd}
    ids, extra = list(ids), 0
    while len(odd) > 2:
        d, _, _, a, b = min((ways[a][0][b], str(a), str(b), a, b) for k, a in enumerate(odd) for b in odd[k + 1:])
        extra += d
        if extra > most:
            return None
        for i in _back(ways[a][1], b):
            edges.append(edges[i])
            ids.append(len(edges) - 1)
        odd = [n for n in odd if n not in (a, b)]
    return _walk(edges, ids)


def _far(edges, ids, start):
    best, came = _paths(edges, ids, start)
    end = max(best, key=lambda n: (best[n], str(n)))
    return end, _back(came, end)


def join(pieces, shortest=800, spur=250, reach=60, back=0):
    """Lines of at least `shortest` metres. Side branches become trails of their own, never jumps.
    With `back`, branches up to that share of the whole are walked out and back instead.
    Returns (line, numbers of the pieces it uses), longest first."""
    edges = _edges(pieces)
    _bridge(edges, reach)
    todo, out = _connected(edges, range(len(edges))), []
    while todo:
        ids = todo.pop()
        if sum(edges[i][3] for i in ids) < shortest:
            continue
        if back and _walk(edges, ids) is None:
            line = _out_and_back(edges, ids, back * sum(edges[i][3] for i in ids))
            if line:
                out.append((line, {edges[i][4] for i in ids} - {None}))
                continue
        # Short dead ends (viewpoints, old corners) would force the walker to turn back: leave them out.
        while (line := _walk(edges, ids)) is None:
            count = defaultdict(int)
            for i in ids:
                count[edges[i][0]] += 1
                count[edges[i][1]] += 1
            ends = [i for i in ids if (count[edges[i][0]] == 1) != (count[edges[i][1]] == 1) and edges[i][3] < spur]
            if not ends:
                break
            ids.remove(min(ends, key=lambda i: edges[i][3]))
        if line is None:
            a, _ = _far(edges, ids, edges[ids[0]][0])
            _, main = _far(edges, ids, a)
            line = _walk(edges, main)
            rest = ids
            ids = main
            todo += _connected(edges, sorted(set(rest) - set(main)))
        if line and length(line) >= shortest:
            out.append((line, {edges[i][4] for i in ids} - {None}))
    return sorted(out, key=lambda t: -length(t[0]))
