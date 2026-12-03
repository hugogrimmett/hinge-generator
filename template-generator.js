// Generates the measurements text, DXF and SVG files for the template download
class TemplateGenerator {
    constructor(geometry, units = 'mm') {
        this.units = units;
        this.unitName = { mm: 'mm', cm: 'cm', in: 'inches' }[units];
        this.measurements = geometry.getMeasurements();

        // Marks and text are sized in proportion to the box, so they keep clear of each other
        // and the drawing looks the same whatever the size of the box or the unit
        const size = Math.max(this.measurements.height, this.measurements.width);
        this.lineWidth = size * 0.001;
        this.markerRadius = size * 0.008;
        this.textHeight = size * 0.018;
        this.decimals = { mm: 1, cm: 2, in: 3 }[units];

        this.colors = { red: '#E63946', blue: '#457B9D', box: '#282828', lid: '#787878' };
    }

    format(num) {
        return Number(num).toFixed(this.decimals);
    }

    // Box pivots outside the box outline (or on its edge), which need a bracket or arm to hold them
    getOutsideBoxPivots() {
        return ['red', 'blue'].filter(color => this.measurements.pivots[color].boxPivotOutside);
    }

    getOutsideBoxPivotNote() {
        const outside = this.getOutsideBoxPivots();
        if (outside.length === 0) return null;
        const names = outside.join(' and ').replace(/^./, c => c.toUpperCase());
        return outside.length === 1 ?
            `${names} box pivot is outside the box, so it needs a bracket.` :
            `${names} box pivots are outside the box, so they need brackets.`;
    }

    // Plain-text summary, used for measurements.txt in both downloads and the PDF information page
    getMeasurementLines() {
        const m = this.measurements;
        const pad = (text, width) => text.padStart(width);
        const xy = (p) => `${pad(this.format(p.x), 9)} ${pad(this.format(p.y), 9)}`;

        const note = this.getOutsideBoxPivotNote();

        return [
            `Hinge measurements (all in ${this.unitName})`,
            '',
            `Height ${this.format(m.height)}, depth ${this.format(m.width)}, lid depth ${this.format(m.depth)}, alpha ${m.angleDegrees.toFixed(1)}\u00B0, gap ${this.format(m.gap)}`,
            '',
            'Pivot centres, measured from the bottom-left corner',
            'of the closed lid:',
            '',
            `                    x         y`,
            `Red, box     ${xy(m.pivots.red.box)}`,
            `Blue, box    ${xy(m.pivots.blue.box)}`,
            `Red, lid     ${xy(m.pivots.red.lid)}`,
            `Blue, lid    ${xy(m.pivots.blue.lid)}`,
            '',
            'Rod lengths, centre to centre:',
            '',
            `Red          ${pad(this.format(m.rods.red), 9)}`,
            `Blue         ${pad(this.format(m.rods.blue), 9)}`,
            ...(note ? ['', note] : [])
        ];
    }

    getMeasurementsText() {
        return [
            ...this.getMeasurementLines(),
            '',
            `Design: ${window.location.href}`,
            ''
        ].join('\n');
    }

    // The lid outline without the edge it shares with the box, so that edge is only drawn (and cut) once
    getLidPath() {
        const { boxVertices, lidVertices } = this.measurements;
        const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-9;
        const isBoxEdge = (a, b) => boxVertices.some((v, i) => {
            const w = boxVertices[(i + 1) % boxVertices.length];
            return (same(a, v) && same(b, w)) || (same(a, w) && same(b, v));
        });

        const count = lidVertices.length;
        const shared = lidVertices.findIndex((v, i) => isBoxEdge(v, lidVertices[(i + 1) % count]));
        if (shared === -1) {
            return [...lidVertices, lidVertices[0]];
        }

        // Start just after the shared edge and go round to its start
        return Array.from({ length: count }, (_, k) => lidVertices[(shared + 1 + k) % count]);
    }

    // Every corner of the closed box and lid, once each, with where its coordinates label goes.
    // Labels sit outside the outline at its four outer corners, and inside it elsewhere, so they
    // stay clear of each other and of the page edge on the left.
    getCorners() {
        const m = this.measurements;
        const near = (a, b) => Math.abs(a - b) < 1e-9;
        const corners = [];
        for (const p of [...m.boxVertices, ...m.lidVertices]) {
            if (!corners.some(c => near(c.x, p.x) && near(c.y, p.y))) corners.push(p);
        }

        const top = Math.max(...corners.map(p => p.y));
        const bottom = Math.min(...corners.map(p => p.y));

        return corners.map(p => {
            const onSide = near(p.x, 0) || near(p.x, m.width);
            const isOrigin = near(p.x, 0) && near(p.y, 0);
            const xy = `(${this.format(p.x)}, ${this.format(p.y)})`;
            return {
                point: { x: p.x, y: p.y },
                text: isOrigin ? `origin ${xy}` : xy,
                isOrigin,
                right: !near(p.x, m.width),
                above: (near(p.y, top) && onSide) || (near(p.y, bottom) && !onSide)
            };
        });
    }

    // Labels shared by the DXF and SVG; each is placed by its baseline-left corner
    getLabels() {
        const m = this.measurements;
        const pivotLabel = (name, p) => ({
            text: `${name} (${this.format(p.x)}, ${this.format(p.y)})`,
            at: { x: p.x + this.markerRadius * 1.5, y: p.y + this.markerRadius * 1.5 },
            color: name.startsWith('Red') ? 'red' : 'blue'
        });

        // Rod labels sit beside the middle of the rod, clear of the line
        const rodLabel = (name, a, b) => {
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            const nx = -(b.y - a.y) / length;
            const ny = (b.x - a.x) / length;
            const side = ny < 0 ? -1 : 1;  // Prefer the side above the rod
            const offset = this.textHeight * 0.8;
            return {
                text: `${name} ${this.format(length)}`,
                at: { x: (a.x + b.x) / 2 + nx * side * offset, y: (a.y + b.y) / 2 + ny * side * offset },
                color: name.startsWith('Red') ? 'red' : 'blue'
            };
        };

        const offset = this.textHeight * 0.4;
        const cornerLabel = (corner) => ({
            text: corner.text,
            at: {
                x: corner.right ? corner.point.x + offset : corner.point.x - offset - this.textWidth(corner.text),
                y: corner.above ? corner.point.y + offset : corner.point.y - offset - this.textHeight
            },
            color: 'box'
        });

        return [
            ...this.getCorners().map(cornerLabel),
            pivotLabel('Red box', m.pivots.red.box),
            pivotLabel('Blue box', m.pivots.blue.box),
            pivotLabel('Red lid', m.pivots.red.lid),
            pivotLabel('Blue lid', m.pivots.blue.lid),
            rodLabel('Red rod', m.pivots.red.box, m.pivots.red.lid),
            rodLabel('Blue rod', m.pivots.blue.box, m.pivots.blue.lid)
        ];
    }

    // Approximate width of a line of text, generous enough for Helvetica and CAD fonts
    textWidth(text) {
        return text.length * this.textHeight * 0.6;
    }

    // Positions of the title lines and the extents of everything drawn, in model units
    getLayout() {
        const m = this.measurements;
        const points = [
            ...m.boxVertices,
            ...m.lidVertices,
            m.pivots.red.box, m.pivots.red.lid,
            m.pivots.blue.box, m.pivots.blue.lid
        ];
        let minX = Math.min(...points.map(p => p.x));
        let maxX = Math.max(...points.map(p => p.x));
        let minY = Math.min(...points.map(p => p.y));
        let maxY = Math.max(...points.map(p => p.y));

        for (const label of this.getLabels()) {
            minX = Math.min(minX, label.at.x);
            maxX = Math.max(maxX, label.at.x + this.textWidth(label.text));
            minY = Math.min(minY, label.at.y);
            maxY = Math.max(maxY, label.at.y + this.textHeight);
        }

        // Title underneath the drawing
        const lineSpacing = this.textHeight * 1.5;
        const titleLines = [
            `Hinge template, 1:1, units ${this.unitName}.`,
            'Origin: bottom-left corner of the closed lid.',
            'The lid outline leaves out the edge it shares with the box.',
            this.getOutsideBoxPivotNote()
        ].filter(Boolean).map((text, i) => ({ text, at: { x: minX, y: minY - lineSpacing * (i + 2) } }));

        for (const line of titleLines) {
            maxX = Math.max(maxX, line.at.x + this.textWidth(line.text));
        }
        minY = titleLines[titleLines.length - 1].at.y;

        const margin = this.textHeight * 2;
        return {
            titleLines,
            bounds: { minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin }
        };
    }

    // Minimal ASCII DXF (R12), readable by most CAD, CNC and laser-cutting software
    generateDxf() {
        const m = this.measurements;
        const { bounds, titleLines } = this.getLayout();
        const n = (num) => Number(num).toFixed(4);
        const out = [];
        const add = (...pairs) => {
            for (let i = 0; i < pairs.length; i += 2) {
                out.push(String(pairs[i]), String(pairs[i + 1]));
            }
        };

        // AutoCAD colour indices
        const aci = { red: 1, blue: 5, box: 7, lid: 8 };
        const layers = [
            { name: 'BOX', color: aci.box },
            { name: 'LID', color: aci.lid },
            { name: 'RODS', color: aci.box },
            { name: 'PIVOTS', color: aci.box },
            { name: 'LABELS', color: aci.box }
        ];

        const line = (layer, a, b, color = 256) => add(
            0, 'LINE', 8, layer, 62, color,
            10, n(a.x), 20, n(a.y), 30, n(0),
            11, n(b.x), 21, n(b.y), 31, n(0)
        );
        const polyline = (layer, vertices, closed) => {
            add(0, 'POLYLINE', 8, layer, 66, 1, 10, n(0), 20, n(0), 30, n(0), 70, closed ? 1 : 0);
            for (const v of vertices) {
                add(0, 'VERTEX', 8, layer, 10, n(v.x), 20, n(v.y), 30, n(0));
            }
            add(0, 'SEQEND', 8, layer);
        };
        const text = (layer, at, value, color = 256) => add(
            0, 'TEXT', 8, layer, 62, color,
            10, n(at.x), 20, n(at.y), 30, n(0),
            40, n(this.textHeight), 1, value.replace(/\u00B0/g, '%%d')
        );

        // Header: version, units and extents
        add(0, 'SECTION', 2, 'HEADER');
        add(9, '$ACADVER', 1, 'AC1009');
        add(9, '$INSUNITS', 70, { mm: 4, cm: 5, in: 1 }[this.units]);
        add(9, '$EXTMIN', 10, n(bounds.minX), 20, n(bounds.minY), 30, n(0));
        add(9, '$EXTMAX', 10, n(bounds.maxX), 20, n(bounds.maxY), 30, n(0));
        // Drawing limits (the page) around the whole drawing
        add(9, '$LIMMIN', 10, n(bounds.minX), 20, n(bounds.minY));
        add(9, '$LIMMAX', 10, n(bounds.maxX), 20, n(bounds.maxY));
        add(0, 'ENDSEC');

        // Tables: line type and layers
        add(0, 'SECTION', 2, 'TABLES');
        add(0, 'TABLE', 2, 'LTYPE', 70, 1);
        add(0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, n(0));
        add(0, 'ENDTAB');
        add(0, 'TABLE', 2, 'LAYER', 70, layers.length);
        for (const layer of layers) {
            add(0, 'LAYER', 2, layer.name, 70, 0, 62, layer.color, 6, 'CONTINUOUS');
        }
        add(0, 'ENDTAB');
        add(0, 'ENDSEC');

        add(0, 'SECTION', 2, 'ENTITIES');
        polyline('BOX', m.boxVertices, true);
        polyline('LID', this.getLidPath(), false);

        for (const color of ['red', 'blue']) {
            const pivots = m.pivots[color];
            line('RODS', pivots.box, pivots.lid, aci[color]);

            // Each pivot gets a point (for snapping and drilling), a circle and a cross
            for (const p of [pivots.box, pivots.lid]) {
                const r = this.markerRadius;
                add(0, 'POINT', 8, 'PIVOTS', 62, aci[color], 10, n(p.x), 20, n(p.y), 30, n(0));
                add(0, 'CIRCLE', 8, 'PIVOTS', 62, aci[color], 10, n(p.x), 20, n(p.y), 30, n(0), 40, n(r));
                line('PIVOTS', { x: p.x - r * 2, y: p.y }, { x: p.x + r * 2, y: p.y }, aci[color]);
                line('PIVOTS', { x: p.x, y: p.y - r * 2 }, { x: p.x, y: p.y + r * 2 }, aci[color]);
            }
        }

        // A small circle marks the origin
        add(0, 'CIRCLE', 8, 'LABELS', 10, n(0), 20, n(0), 30, n(0), 40, n(this.markerRadius / 2));
        for (const label of this.getLabels()) {
            text('LABELS', label.at, label.text, aci[label.color]);
        }
        for (const titleLine of titleLines) {
            text('LABELS', titleLine.at, titleLine.text);
        }

        add(0, 'ENDSEC');
        add(0, 'EOF');

        return out.join('\r\n') + '\r\n';
    }

    // SVG sized in physical units, so it prints and imports at 1:1
    generateSvg() {
        const m = this.measurements;
        const { bounds, titleLines } = this.getLayout();
        const n = (num) => Number(num).toFixed(4);
        const width = bounds.maxX - bounds.minX;
        const height = bounds.maxY - bounds.minY;

        // SVG has y pointing down, so flip about the top of the drawing
        const tx = (p) => ({ x: p.x - bounds.minX, y: bounds.maxY - p.y });
        const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const pointList = (vertices) => vertices.map(tx).map(p => `${n(p.x)},${n(p.y)}`).join(' ');
        const dash = ` stroke-dasharray="${n(this.lineWidth * 6)} ${n(this.lineWidth * 6)}"`;

        const line = (a, b, color) => {
            const p = tx(a), q = tx(b);
            return `    <line x1="${n(p.x)}" y1="${n(p.y)}" x2="${n(q.x)}" y2="${n(q.y)}" stroke="${color}"/>`;
        };
        const text = (at, value, color) => {
            const p = tx(at);
            return `    <text x="${n(p.x)}" y="${n(p.y)}" fill="${color}">${escape(value)}</text>`;
        };

        const parts = [];
        parts.push(`  <g id="box">`, `    <polygon points="${pointList(m.boxVertices)}" fill="none" stroke="${this.colors.box}"/>`, `  </g>`);
        parts.push(`  <g id="lid">`, `    <polyline points="${pointList(this.getLidPath())}" fill="none" stroke="${this.colors.lid}"${dash}/>`, `  </g>`);

        for (const color of ['red', 'blue']) {
            const pivots = m.pivots[color];
            const r = this.markerRadius;
            parts.push(`  <g id="${color}-rod" stroke-width="${n(this.lineWidth * 2)}">`);
            parts.push(line(pivots.box, pivots.lid, this.colors[color]));
            parts.push(`  </g>`);
            parts.push(`  <g id="${color}-pivots">`);
            for (const p of [pivots.box, pivots.lid]) {
                const c = tx(p);
                parts.push(`    <circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r)}" fill="none" stroke="${this.colors[color]}"/>`);
                parts.push(line({ x: p.x - r * 2, y: p.y }, { x: p.x + r * 2, y: p.y }, this.colors[color]));
                parts.push(line({ x: p.x, y: p.y - r * 2 }, { x: p.x, y: p.y + r * 2 }, this.colors[color]));
            }
            parts.push(`  </g>`);
        }

        parts.push(`  <g id="labels" stroke="none" font-family="Helvetica, Arial, sans-serif" font-size="${n(this.textHeight)}">`);
        const origin = tx({ x: 0, y: 0 });
        parts.push(`    <circle cx="${n(origin.x)}" cy="${n(origin.y)}" r="${n(this.markerRadius / 2)}" fill="${this.colors.box}"/>`);
        for (const label of this.getLabels()) {
            parts.push(text(label.at, label.text, this.colors[label.color]));
        }
        for (const titleLine of titleLines) {
            parts.push(text(titleLine.at, titleLine.text, this.colors.box));
        }
        parts.push(`  </g>`);

        return [
            `<?xml version="1.0" encoding="UTF-8"?>`,
            `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}${this.units}" height="${n(height)}${this.units}" viewBox="0 0 ${n(width)} ${n(height)}">`,
            `  <title>${escape(titleLines.map(l => l.text).join(' '))}</title>`,
            `  <g fill="none" stroke-width="${n(this.lineWidth)}" stroke-linecap="round">`,
            ...parts,
            `  </g>`,
            `</svg>`,
            ''
        ].join('\n');
    }
}
