"""python test_joining.py"""
from joining import dist, join, length


def way(*pts):
    return [((x, y), x / 1000, 47 + y / 1000) for x, y in pts]


def check(lines, count):
    assert len(lines) == count, len(lines)
    for line, _ in lines:
        assert max(dist(a, b) for a, b in zip(line, line[1:])) < 1200, "a jump"


# pieces out of order and pointing both ways
check(join([way((10, 0), (20, 0)), way((10, 0), (0, 0)), way((20, 0), (30, 0))]), 1)
# a branch in the middle of a piece becomes a trail of its own
two = join([way(*((x, 0) for x in range(0, 40, 5))), way(*((20, y) for y in range(0, 9, 4)))])
check(two, 2)
assert two[0][1] == {0} and two[1][1] == {1}
# a loop on a stick stays whole
stick = [way((0, 0), (10, 0)), way((10, 0), (20, 0), (20, 10), (10, 10), (10, 0))]
check(join(stick), 1)
assert abs(length(join(stick)[0][0]) - sum(length([p[1:] for p in w]) for w in stick)) < 1
# a gap at a road crossing is closed, a wide one is not
check(join([way((0, 0), (12, 0)), way((12.5, 0), (25, 0))]), 1)
check(join([way((0, 0), (12, 0)), way((15, 0), (27, 0))]), 2)
# a short dead end is left out, short trails are not listed
assert length(join([way((0, 0), (10, 0), (20, 0)), way((10, 0), (10, 1))])[0][0]) < 1530
check(join([way((0, 0), (5, 0))]), 0)
# with back, a summit branch is walked out and back, and a wide network still falls apart into trails
summit = [way((0, 0), (10, 0)), way((10, 0), (20, 0)), way((10, 0), (10, 4))]
got = join(summit, back=0.35)
check(got, 1)
assert ((10, 4)[0] / 1000, 47 + 4 / 1000) in [tuple(p) for p in got[0][0]]
assert got[0][1] == {0, 1, 2}
assert len(join([way((0, 0), (20, 0)), way((20, 0), (40, 0)), way((20, 0), (20, 20)), way((20, 0), (20, -20))], back=0.35)) > 1
print("ok")
