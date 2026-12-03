// Tests for the geometry, measurements and STL pin layout. Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Load the browser scripts into one context, as the page does
const context = vm.createContext({
    window: { location: { href: 'http://localhost:8000/' } },
    jscadModeling: {},
    console
});
for (const file of ['geometry.js', 'template-generator.js', 'stl-generator.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
}
const { BoxGeometry, TemplateGenerator, STLGenerator } = vm.runInContext('({ BoxGeometry, TemplateGenerator, STLGenerator })', context);

// A design as a shared link describes it: box size, lid pivots and box pivot distances
function makeDesign({ height, width, depth, alphaDeg, gap, rcx, rcy, bcx, bcy, rbd, bbd }) {
    const g = new BoxGeometry(height, width, depth, alphaDeg, gap);
    g.redClosedPoint = { x: rcx, y: rcy };
    g.blueClosedPoint = { x: bcx, y: bcy };
    g.updateRedOpenPoint();
    g.updateBlueOpenPoint();
    g.updateConstraintLines();
    g.setBoxPointFromDistance('red', rbd);
    g.setBoxPointFromDistance('blue', bbd);
    return g;
}

const designs = {
    default: { height: 30, width: 40, depth: 10, alphaDeg: 75, gap: 1, rcx: 2.5, rcy: 15, bcx: 5, bcy: 26.667, rbd: -6, bbd: 6 },
    // From GitHub issue 3
    steve: { height: 30, width: 30, depth: 15, alphaDeg: 75, gap: 0, rcx: 7.534, rcy: 14.558, bcx: 5, bcy: 26.667, rbd: -0.064, bbd: 5.627 },
    // Sweeps the full arc, but on the other branch of the linkage, so the lid ends up in the wrong place
    wrongBranch: { height: 38.012, width: 52.702, depth: 20.117, alphaDeg: 1.008 * 180 / Math.PI, gap: 2.854, rcx: 14.126, rcy: 37.523, bcx: 5.82, bcy: 20.429, rbd: 0.549, bbd: -15.074 },
    collision: { height: 30, width: 40, depth: 10, alphaDeg: 75, gap: 1, rcx: 6.76, rcy: 17.91, bcx: 2.41, bcy: 18.17, rbd: -3.431, bbd: -8.424 }
};

// Simple repeatable random numbers
function random(seed) {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

// Random designs with both lid pivots inside the lid
function* randomDesigns(count) {
    const rand = random(1);
    for (let k = 0; k < count; k++) {
        const height = 20 + rand() * 30, width = 20 + rand() * 40, depth = 5 + rand() * 20;
        const g = new BoxGeometry(height, width, depth, 30 + rand() * 60, rand() * 3);
        const lid = g.getClosedLidVertices();
        const pick = () => {
            for (let t = 0; t < 100; t++) {
                const p = { x: rand() * depth, y: rand() * height };
                if (g.isPointInPolygon(p, lid)) return p;
            }
            return null;
        };
        const rc = pick(), bc = pick();
        if (!rc || !bc) continue;
        yield makeDesign({ height, width, depth, alphaDeg: g.closedAngle * 180 / Math.PI, gap: g.gap,
            rcx: rc.x, rcy: rc.y, bcx: bc.x, bcy: bc.y, rbd: (rand() - 0.5) * height, bbd: (rand() - 0.5) * height });
    }
}

// Run the linkage the way the animation does and return how far the blue lid pivot ends from its open position
function animationEndError(g) {
    const range = g.getValidAngleRange();
    g.fourBarConfig = g.getFourBarConfig();
    for (let i = 0; i <= 400; i++) {
        if (!g.updateFourBarPosition(range.start - (range.start - range.end) * i / 400)) return Infinity;
    }
    return g.distance(g.fourBarConfig.outputFollower, g.blueOpenPoint);
}

test('known designs are valid or invalid as expected', () => {
    assert.strictEqual(makeDesign(designs.default).isValidRangeReachable(), true);
    assert.strictEqual(makeDesign(designs.steve).isValidRangeReachable(), true);
    assert.strictEqual(makeDesign(designs.wrongBranch).isValidRangeReachable(), false);
});

test('valid designs open fully when animated', () => {
    let checked = 0;
    for (const g of randomDesigns(1500)) {
        if (!g.isValidRangeReachable()) continue;
        checked++;
        // Allow for designs passing within a whisker of a point where the linkage locks
        assert.ok(animationEndError(g) < 0.02 * g.height, `design ends ${animationEndError(g)} from open`);
    }
    assert.ok(checked > 200);
});

test('equal link lengths are exact and keep both positions reachable', () => {
    let matched = 0;
    for (const g of randomDesigns(500)) {
        if (!g.matchLinkLength('blue') && !g.matchLinkLength('red')) continue;
        matched++;
        const closed = c => g.distance(g[c + 'BoxPoint'], g[c + 'ClosedPoint']);
        const open = c => g.distance(g[c + 'BoxPoint'], g[c + 'OpenPoint']);
        assert.ok(Math.abs(closed('red') - closed('blue')) < 1e-9);
        assert.ok(Math.abs(closed('red') - open('red')) < 1e-9);
        assert.ok(Math.abs(closed('blue') - open('blue')) < 1e-9);
    }
    assert.ok(matched > 100);
});

test('collisions are found without running the animation', () => {
    assert.ok(makeDesign(designs.collision).getCollisionPoints().size > 0);
    assert.strictEqual(makeDesign(designs.default).getCollisionPoints().size, 0);
});

test('lid pivots on the lid edge stay put when the box is resized', () => {
    const g = new BoxGeometry(30, 40, 10, 75, 1);
    const onEdge = { x: 5, y: 30 };  // On the top edge of the lid
    g.tryPreserveLidPivot('red', onEdge);
    assert.deepStrictEqual(g.redClosedPoint, onEdge);
});

test('edge tolerance means the same in any unit', () => {
    const mm = new BoxGeometry(300, 400, 100, 75, 10);
    const cm = new BoxGeometry(30, 40, 10, 75, 1);
    assert.ok(Math.abs(mm.edgeThreshold / 10 - cm.edgeThreshold) < 1e-12);
});

test('STL pins: each rod gets the same pin height at both ends', () => {
    for (const g of randomDesigns(300)) {
        const stl = new STLGenerator(g, 'cm', {});
        const lower = g.getLowerRodColor();
        const box = stl.getPinPoints('Box');
        const lid = stl.getPinPoints('Closed');
        assert.deepStrictEqual(box.short, stl.geometry[lower + 'BoxPoint']);
        assert.deepStrictEqual(lid.short, stl.geometry[lower + 'ClosedPoint']);
    }
});

test('STL measurements file uses the chosen unit for the box size', () => {
    const g = makeDesign(designs.default);
    const text = new STLGenerator(g, 'cm', {}).generateInfoText();
    assert.match(text, /all in cm/);
    assert.match(text, /Height 30\.00, depth 40\.00, lid depth 10\.00/);
    assert.doesNotMatch(text, /Height 300/);
});

test('template notes box pivots outside the box', () => {
    const steve = new TemplateGenerator(makeDesign(designs.steve), 'cm');
    assert.match(steve.getMeasurementsText(), /box pivots? (is|are) outside the box/);
    const inside = makeDesign({ ...designs.default, rbd: -3, bbd: -6 });
    assert.ok(!inside.isBoxPivotOutside('red') && !inside.isBoxPivotOutside('blue'));
    assert.doesNotMatch(new TemplateGenerator(inside, 'cm').getMeasurementsText(), /outside the box/);
});

test('DXF has one closed box outline and an open lid path', () => {
    const dxf = new TemplateGenerator(makeDesign(designs.steve), 'mm').generateDxf().split('\r\n');
    const polylines = [];
    for (let i = 0; i < dxf.length; i++) {
        if (dxf[i] === 'POLYLINE') polylines.push({ layer: dxf[i + 2], closed: dxf[dxf.indexOf('70', i) + 1] });
    }
    assert.deepStrictEqual(polylines, [{ layer: 'BOX', closed: '1' }, { layer: 'LID', closed: '0' }]);
});

test('equalising link lengths picks a design that can open whenever there is one', () => {
    let withValidOption = 0;
    for (const g of randomDesigns(500)) {
        const original = g.savePivots();
        let anyValid = false;
        for (const color of ['red', 'blue']) {
            for (const flip of [false, true]) {
                g.restorePivots(original);
                if (flip) g.setBoxPointFromDistance(color, -g.getBoxPointDistance(color));
                anyValid = anyValid || (g.matchLinkLength(color) && g.isValidRangeReachable());
            }
        }
        g.restorePivots(original);
        if (!anyValid) continue;
        withValidOption++;
        assert.ok(g.equaliseLinkLengths());
        assert.ok(Math.abs(g.distance(g.redBoxPoint, g.redClosedPoint) - g.distance(g.blueBoxPoint, g.blueClosedPoint)) < 1e-9);
        assert.strictEqual(g.isValidRangeReachable(), true);
    }
    assert.ok(withValidOption > 20);
});

test('moving a lid pivot keeps its rod the same length to the closed and open pivots', () => {
    for (const color of ['red', 'blue']) {
        const g = makeDesign(designs.default);
        g.moveLidPoint({ x: 6, y: 22 }, color + 'Closed');
        const closed = g.distance(g[color + 'BoxPoint'], g[color + 'ClosedPoint']);
        const open = g.distance(g[color + 'BoxPoint'], g[color + 'OpenPoint']);
        assert.ok(Math.abs(closed - open) < 1e-9, `${color}: ${closed} to closed, ${open} to open`);
    }
});

test('template measurements are all taken from the bottom-left corner of the closed lid', () => {
    // A lid with a triangular end, whose bottom-left corner is above the box's
    const g = makeDesign({ height: 30, width: 40, depth: 15, alphaDeg: 30, gap: 1, rcx: 3, rcy: 25, bcx: 8, bcy: 28, rbd: -6, bbd: 6 });
    const lidCorner = { x: 0, y: 30 - 15 * Math.tan(Math.PI / 6) };
    const m = g.getMeasurements();
    assert.ok(Math.abs(m.pivots.red.lid.y - (25 - lidCorner.y)) < 1e-9);
    assert.ok(m.lidVertices.some(v => Math.abs(v.x) < 1e-9 && Math.abs(v.y) < 1e-9));
    const text = new TemplateGenerator(g, 'cm').getMeasurementsText();
    assert.match(text, /bottom-left corner\nof the closed lid/);
    assert.doesNotMatch(text, /right|down/);
    // Where the lid's end is not a triangle, that is the bottom-left corner of the box as well
    const origin = makeDesign(designs.steve).getTemplateOrigin();
    assert.ok(origin.x === 0 && origin.y === 0);
});
