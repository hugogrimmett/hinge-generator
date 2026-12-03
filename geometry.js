// Names: in the page, "Depth" is width here (front to back of the box) and "Lid depth" is depth.
// The URL keys use the names in this file, so links keep working.
class BoxGeometry {
    constructor(height, width, depth, angle, gap) {
        // Box dimensions
        this.height = height;
        this.width = width;
        this.depth = depth;
        this.gap = gap || 0;
        
        // Lid angle
        this.closedAngle = angle * Math.PI / 180;
        this.openAngle = Math.PI - this.closedAngle;
        
        // Initialize pivot points
        this.redBoxPoint = null;
        this.blueBoxPoint = null;
        this.redClosedPoint = null;
        this.blueClosedPoint = null;
        this.redOpenPoint = null;
        this.blueOpenPoint = null;
        
        // Initialize center of rotation
        this.centerOfRotation = null;
        
        // Initialize constraint lines
        this.redConstraintLine = null;
        this.blueConstraintLine = null;
        
        // Animation state (the renderer drives the animation)
        this.isAnimating = false;

        // Four-bar linkage solver
        this.fourBarConfig = null;

        // Moving lid state
        this.movingLidVertices = null;

        // Link length constraint
        this.constrainLinkLengths = false;

        // Results of sweeping the linkage from closed to open, see getMotion()
        this.motion = null;

        // Collision tracking
        this.detectionGridSize = Math.max(this.width, this.height) / 100;  // 100 pixels across the larger side
        // How close to an edge counts as on it, relative to the box so it means the same in any unit
        this.edgeThreshold = 0.001 * Math.max(this.height, this.width);

        // Initialize pivot points
        this.initializePivotPoints();
        this.updateConstraintLines();
        this.initializeFourBar();
    }
    
    circleIntersection(c1, c2, r1, r2) {
        const dx = c2.x - c1.x;
        const dy = c2.y - c1.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        
        // Check if circles are too far apart or too close
        if (d > r1 + r2 || d < Math.abs(r1 - r2)) {
            return [];
        }
        
        // Check if circles are coincident
        if (d < 1e-10 && Math.abs(r1 - r2) < 1e-10) {
            return [];
        }
        
        const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
        const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));  // Use max to avoid negative sqrt
        
        const x2 = c1.x + (dx * a) / d;
        const y2 = c1.y + (dy * a) / d;
        
        const rx = -dy * (h / d);
        const ry = dx * (h / d);
        
        return [
            {x: x2 + rx, y: y2 + ry},
            {x: x2 - rx, y: y2 - ry}
        ];
    }
    
    initializeFourBar() {
        // Don't initialize four-bar linkage until animation starts
        this.fourBarConfig = null;
        this.movingLidVertices = null;
    }
    
    updateFourBarPosition(angle) {
        if (!this.fourBarConfig) return false;
        
        // Store current state
        const prevConfig = { ...this.fourBarConfig };
        
        // Update input angle
        this.fourBarConfig.inputAngle = angle;
        
        // Calculate new input follower position
        this.fourBarConfig.inputFollower = {
            x: this.fourBarConfig.inputGround.x + Math.cos(angle) * this.fourBarConfig.inputLength,
            y: this.fourBarConfig.inputGround.y + Math.sin(angle) * this.fourBarConfig.inputLength
        };
        
        // Find intersection of follower and output circles
        const intersections = this.circleIntersection(
            this.fourBarConfig.inputFollower,
            this.fourBarConfig.outputGround,
            this.fourBarConfig.followerLength,
            this.fourBarConfig.outputLength
        );
        
        if (intersections.length === 0) {
            // No valid configuration - revert
            this.fourBarConfig = prevConfig;
            return false;
        }
        
        // Choose intersection closest to previous output end, which keeps the linkage on one branch
        const [pos1, pos2] = intersections;
        const d1 = this.distance(pos1, prevConfig.outputFollower);
        const d2 = this.distance(pos2, prevConfig.outputFollower);
        this.fourBarConfig.outputFollower = d1 < d2 ? pos1 : pos2;
        
        // Move the closed lid rigidly so its pivots land on the new follower positions
        const toMovingLid = this.getLidTransform(this.fourBarConfig.inputFollower, this.fourBarConfig.outputFollower);
        this.movingLidVertices = this.getClosedLidVertices().map(toMovingLid);
        
        return true;
    }
    
    // The rigid motion that takes the closed lid to the position where its red and blue
    // pivots are at redPivot and bluePivot
    getLidTransform(redPivot, bluePivot) {
        const cx = this.blueClosedPoint.x - this.redClosedPoint.x;
        const cy = this.blueClosedPoint.y - this.redClosedPoint.y;
        const fx = bluePivot.x - redPivot.x;
        const fy = bluePivot.y - redPivot.y;
        const lengths = Math.hypot(cx, cy) * Math.hypot(fx, fy);
        const cos = (cx * fx + cy * fy) / lengths;
        const sin = (cx * fy - cy * fx) / lengths;
        
        return (p) => {
            const x = p.x - this.redClosedPoint.x;
            const y = p.y - this.redClosedPoint.y;
            return {
                x: redPivot.x + x * cos - y * sin,
                y: redPivot.y + x * sin + y * cos
            };
        };
    }
    
    // Helper to calculate distance between two points
    distance(p1, p2) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        return Math.sqrt(dx * dx + dy * dy);
    }
    
    initializePivotPoints() {
        // Initialize center of rotation
        this.centerOfRotation = {
            x: (this.width - this.gap)/2,
            y: this.height
        };
        
        // Initialize red closed points at default positions
        this.redClosedPoint = {
            x: this.depth/4,
            y: this.height/2
        };
        
        // Initialize blue closed points at default positions (different location)
        this.blueClosedPoint = {
            x: this.depth/2,
            y: this.height - this.depth/3
        };
        
        // Calculate open points from closed points
        this.updateRedOpenPoint();
        this.updateBlueOpenPoint();
        
        // Initialize box points at default positions only if they don't exist
        // This allows setBoxPivotPositions to restore them properly
        if (!this.redBoxPoint && !this.blueBoxPoint) {
            const redLen = this.height * 0.2;
            this.redBoxPoint = {
                x: this.centerOfRotation.x,
                y: this.centerOfRotation.y - redLen
            };
            
            const blueLen = this.height * -0.2;
            this.blueBoxPoint = {
                x: this.centerOfRotation.x,
                y: this.centerOfRotation.y - blueLen
            };
        }
    }
    
    updateConstraintLines() {
        const center = this.centerOfRotation;
        
        // Red constraint line
        const redDx = center.x - this.redClosedPoint.x;
        const redDy = center.y - this.redClosedPoint.y;
        const redLen = Math.sqrt((redDx ** 2) + (redDy ** 2));
        const redDirX = redDx / redLen;
        const redDirY = redDy / redLen;
        
        // Calculate box vector (rotate 90 degrees)
        const redPerpX = -redDirY;
        const redPerpY = redDirX;
        
        // Store perpendicular direction and center of rotation
        this.redConstraintLine = {
            perpX: redPerpX,
            perpY: redPerpY,
            center: center, // Store center of rotation directly
            dirX: redDirX,
            dirY: redDirY
        };
        
        // Blue constraint line (similar calculation)
        const blueDx = center.x - this.blueClosedPoint.x;
        const blueDy = center.y - this.blueClosedPoint.y;
        const blueLen = Math.sqrt((blueDx ** 2) + (blueDy ** 2));
        const blueDirX = blueDx / blueLen;
        const blueDirY = blueDy / blueLen;
        
        const bluePerpX = -blueDirY;
        const bluePerpY = blueDirX;
        
        // Store perpendicular direction and center of rotation
        this.blueConstraintLine = {
            perpX: bluePerpX,
            perpY: bluePerpY,
            center: center, // Store center of rotation directly
            dirX: blueDirX,
            dirY: blueDirY
        };
    }
    
    // Get box vertices
    getBoxVertices() {
        const criticalAngle = Math.atan2(this.height, this.depth);
        
        if (this.closedAngle <= criticalAngle) {
            return [
                {x: 0, y: 0},                                // A
                {x: this.width, y: 0},                      // B
                {x: this.width, y: this.height},            // C
                {x: this.depth, y: this.height},            // D
                {x: 0, y: this.height - this.depth * Math.tan(this.closedAngle)} // E
            ];
        } else {
            return [
                {x: this.depth - this.height / Math.tan(this.closedAngle), y: 0}, // A
                {x: this.width, y: 0},                      // B
                {x: this.width, y: this.height},            // C
                {x: this.depth, y: this.height}             // D
            ];
        }
    }
    
    // Get closed lid vertices
    getClosedLidVertices() {
        const criticalAngle = Math.atan2(this.height, this.depth);
        
        if (this.closedAngle <= criticalAngle) {
            return [
                {x: 0, y: this.height},                     // A
                {x: this.depth, y: this.height},            // B
                {x: 0, y: this.height - this.depth * Math.tan(this.closedAngle)} // C
            ];
        } else {
            return [
                {x: 0, y: this.height},                     // A
                {x: this.depth, y: this.height},            // B
                {x: this.depth - this.height / Math.tan(this.closedAngle), y: 0}, // C
                {x: 0, y: 0}                               // D
            ];
        }
    }
    
    // Get open lid vertices
    getOpenLidVertices() {
        const criticalAngle = Math.atan2(this.height, this.depth);
        
        if (this.closedAngle <= criticalAngle) {
            return [
                {x: this.width - this.gap, y: this.height},                    // A'
                {x: this.width - this.gap - this.depth, y: this.height},      // B'
                {x: this.width - this.gap, y: this.height + this.depth * Math.tan(this.closedAngle)} // C'
            ];
        } else {
            return [
                {x: this.width - this.gap, y: this.height},                    // A'
                {x: this.width - this.gap - this.depth, y: this.height},      // B'
                {x: this.width - this.gap - this.depth + this.height / Math.tan(this.closedAngle), y: 2 * this.height}, // C'
                {x: this.width - this.gap, y: 2 * this.height}               // D'
            ];
        }
    }
    
    // Update the red open point based on the closed point
    updateRedOpenPoint() {
        const center = this.centerOfRotation;
        if (!center || !this.redClosedPoint) return;
        
        // Get vector from center to closed point
        const dx = this.redClosedPoint.x - center.x;
        const dy = this.redClosedPoint.y - center.y;
        
        // Set open point opposite to closed point
        this.redOpenPoint = {
            x: center.x - dx,
            y: center.y - dy
        };
    }
    
    // Update the blue open point based on the closed point
    updateBlueOpenPoint() {
        const center = this.centerOfRotation;
        if (!center || !this.blueClosedPoint) return;
        
        // Get vector from center to closed point
        const dx = this.blueClosedPoint.x - center.x;
        const dy = this.blueClosedPoint.y - center.y;
        
        // Set open point opposite to closed point
        this.blueOpenPoint = {
            x: center.x - dx,
            y: center.y - dy
        };
    }
    
    // Get four-bar configuration without modifying state
    getFourBarConfig() {
        return {
            // Ground points
            inputGround: this.redBoxPoint,
            outputGround: this.blueBoxPoint,
            // Moving points
            inputFollower: this.redClosedPoint,
            outputFollower: this.blueClosedPoint,
            // Link lengths
            inputLength: this.distance(this.redBoxPoint, this.redClosedPoint),
            outputLength: this.distance(this.blueBoxPoint, this.blueClosedPoint),
            followerLength: this.distance(this.redClosedPoint, this.blueClosedPoint),
            inputAngle: Math.atan2(
                this.redClosedPoint.y - this.redBoxPoint.y,
                this.redClosedPoint.x - this.redBoxPoint.x
            )
        };
    }
    
    // Move points with constraints
    moveLidPoint(point, type) {
        // Get the points we're working with based on type: 'redClosed' or 'blueClosed'
        const points = {
            redClosed: {
                self: this.redClosedPoint,
                box: this.redBoxPoint,
                other: this.blueClosedPoint,
                otherBox: this.blueBoxPoint,
                updateOpen: () => this.updateRedOpenPoint(),
                updateBox: (p) => { this.redBoxPoint = p; }
            },
            blueClosed: {
                self: this.blueClosedPoint,
                box: this.blueBoxPoint,
                other: this.redClosedPoint,
                otherBox: this.redBoxPoint,
                updateOpen: () => this.updateBlueOpenPoint(),
                updateBox: (p) => { this.blueBoxPoint = p; }
            }
        };
        
        const current = points[type];
        if (!current) return;
        
        // Store current positions for potential rollback
        const previous = this.savePivots();
        
        // Constrain to lid boundaries - if outside, snap to nearest point on lid
        const lidVertices = this.getClosedLidVertices();
        let targetPoint = point;
        if (!this.isPointInOrOnPolygon(point, lidVertices)) {
            targetPoint = this.findNearestPointInPolygon(point, lidVertices);
        }
        
        // Update point position. The point provided is always the new location of the closed pivot point.
        if (type === 'redClosed') {
            this.redClosedPoint = targetPoint;
        } else {
            this.blueClosedPoint = targetPoint;
        }

        // Update open point position
        if (type === 'redClosed') {
            this.updateRedOpenPoint();
        } else {
            this.updateBlueOpenPoint();
        }

        // update constraints
        this.updateConstraintLines();
        
        // Project box point onto perpendicular line through COR, using the line just updated
        const center = this.centerOfRotation;
        const line = type === 'redClosed' ? this.redConstraintLine : this.blueConstraintLine;
        const dist = this.distance(current.box, center);
        
        // Try both sides of the perpendicular line and keep the one closer to current position
        const sides = [1, -1];
        let bestPoint = null;
        let bestDist = Infinity;
        
        for (const side of sides) {
            const newPoint = {
                x: center.x - line.perpX * dist * side,
                y: center.y - line.perpY * dist * side
            };
            
            const distToOld = this.distance(newPoint, current.box);
            if (distToOld < bestDist) {
                bestDist = distToOld;
                bestPoint = newPoint;
            }
        }
        
        // Update box point to closest valid position
        current.updateBox(bestPoint);
        current.updateOpen();
        this.updateConstraintLines();
        
        // If link lengths should be constrained, make the other rod match this one,
        // or failing that this rod match the other one; otherwise undo the move
        if (this.constrainLinkLengths) {
            const color = type === 'redClosed' ? 'red' : 'blue';
            const otherColor = color === 'red' ? 'blue' : 'red';
            if (!this.matchLinkLength(otherColor) && !this.matchLinkLength(color)) {
                this.restorePivots(previous);
            }
        }
    }
    
    moveRedClosedPoint(point) {
        this.moveLidPoint(point, 'redClosed');
    }
    
    moveBlueClosedPoint(point) {
        this.moveLidPoint(point, 'blueClosed');
    }
    
    moveBoxPoint(point, type) {
        // Get current point data
        const current = type === 'redBox' ? {
            box: this.redBoxPoint,
            closed: this.redClosedPoint,
            constraintLine: this.redConstraintLine,
            updateBox: (p) => { this.redBoxPoint = p; },
            updateOpen: () => { this.updateRedOpenPoint(); }
        } : {
            box: this.blueBoxPoint,
            closed: this.blueClosedPoint,
            constraintLine: this.blueConstraintLine,
            updateBox: (p) => { this.blueBoxPoint = p; },
            updateOpen: () => { this.updateBlueOpenPoint(); }
        };
        
        // Project point onto constraint line
        const line = current.constraintLine;
        
        // Create two points along the perpendicular line for projection
        const center = line.center;
        const perpX = line.perpX;
        const perpY = line.perpY;
        const perpStart = {
            x: center.x - perpX * this.height,
            y: center.y - perpY * this.height
        };
        const perpEnd = {
            x: center.x + perpX * this.height,
            y: center.y + perpY * this.height
        };
        
        // Project the point onto the perpendicular line
        const newBoxPoint = this.projectPointOntoLineSegment(point, perpStart, perpEnd);
        
        // Store current positions for potential rollback
        const previous = this.savePivots();
        
        // Update the box point position
        current.updateBox(newBoxPoint);
        current.updateOpen();
        this.updateConstraintLines();
        
        // If link lengths should be constrained, make the other rod match this one; otherwise undo the move
        if (this.constrainLinkLengths) {
            const otherColor = type === 'redBox' ? 'blue' : 'red';
            if (!this.matchLinkLength(otherColor)) {
                this.restorePivots(previous);
            }
        }
    }
    
    moveRedBoxPoint(point) {
        this.moveBoxPoint(point, 'redBox');
    }
    
    moveBlueBoxPoint(point) {
        this.moveBoxPoint(point, 'blueBox');    }
    
    // Helper to project point onto line segment
    projectPointOntoLineSegment(point, start, end) {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const len2 = dx * dx + dy * dy;
        
        if (len2 === 0) return start;
        
        const t = Math.max(0, Math.min(1, 
            ((point.x - start.x) * dx + (point.y - start.y) * dy) / len2
        ));
        
        return {
            x: start.x + t * dx,
            y: start.y + t * dy
        };
    }
    
    // Get red connection line
    getRedConnectionLine() {
        if (!this.redBoxPoint || !this.redOpenPoint || !this.redClosedPoint) return null;
        
        return {
            boxPoint: this.redBoxPoint,
            closedPoint: this.redClosedPoint,
            openPoint: this.redOpenPoint,
            perpStart: this.redConstraintLine ? this.redConstraintLine.center : null,
            perpEnd: this.redConstraintLine ? this.redConstraintLine.center : null
        };
    }
    
    // Get blue connection line
    getBlueConnectionLine() {
        if (!this.blueBoxPoint || !this.blueOpenPoint || !this.blueClosedPoint) return null;
        
        return {
            boxPoint: this.blueBoxPoint,
            closedPoint: this.blueClosedPoint,
            openPoint: this.blueOpenPoint,
            perpStart: this.blueConstraintLine ? this.blueConstraintLine.center : null,
            perpEnd: this.blueConstraintLine ? this.blueConstraintLine.center : null
        };
    }
    
    // Point selection helpers
    isPointNearRedOpenPoint(point, threshold) {
        const dx = point.x - this.redOpenPoint.x;
        const dy = point.y - this.redOpenPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    isPointNearRedClosedPoint(point, threshold) {
        const dx = point.x - this.redClosedPoint.x;
        const dy = point.y - this.redClosedPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    isPointNearBlueOpenPoint(point, threshold) {
        const dx = point.x - this.blueOpenPoint.x;
        const dy = point.y - this.blueOpenPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    isPointNearBlueClosedPoint(point, threshold) {
        const dx = point.x - this.blueClosedPoint.x;
        const dy = point.y - this.blueClosedPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    isPointNearRedBoxPoint(point, threshold) {
        const dx = point.x - this.redBoxPoint.x;
        const dy = point.y - this.redBoxPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    isPointNearBlueBoxPoint(point, threshold) {
        const dx = point.x - this.blueBoxPoint.x;
        const dy = point.y - this.blueBoxPoint.y;
        return dx * dx + dy * dy <= threshold * threshold;
    }
    
    // Get center of rotation
    getCenterOfRotation() {
        return this.centerOfRotation;
    }
    
    // Helper function to calculate distance from a point to a line segment
    getDistanceFromPointToLineSegment(point, lineStart, lineEnd) {
        const A = point.x - lineStart.x;
        const B = point.y - lineStart.y;
        const C = lineEnd.x - lineStart.x;
        const D = lineEnd.y - lineStart.y;
        
        const dot = A * C + B * D;
        const lenSq = C * C + D * D;
        let param = -1;
        
        if (lenSq !== 0) // To avoid division by zero
            param = dot / lenSq;
        
        let xx, yy;
        
        if (param < 0) {
            xx = lineStart.x;
            yy = lineStart.y;
        } else if (param > 1) {
            xx = lineEnd.x;
            yy = lineEnd.y;
        } else {
            xx = lineStart.x + param * C;
            yy = lineStart.y + param * D;
        }
        
        const dx = point.x - xx;
        const dy = point.y - yy;
        
        return Math.sqrt(dx * dx + dy * dy);
    }
    
    // Point strictly inside a polygon: points within edgeThreshold of an edge count as outside.
    // Used for collisions, so the edge the lid shares with the box doesn't count as overlap.
    isPointInPolygon(point, vertices) {
        return this.isRayCastInside(point, vertices) && this.distanceToPolygonEdge(point, vertices) >= this.edgeThreshold;
    }
    
    // Point inside a polygon or on its edge, within edgeThreshold. Used for pivots, which may sit on an edge.
    isPointInOrOnPolygon(point, vertices) {
        return this.isRayCastInside(point, vertices) || this.distanceToPolygonEdge(point, vertices) < this.edgeThreshold;
    }
    
    isRayCastInside(point, vertices) {
        let inside = false;
        for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
            const vi = vertices[i];
            const vj = vertices[j];
            if (((vi.y > point.y) !== (vj.y > point.y)) &&
                (point.x < (vj.x - vi.x) * (point.y - vi.y) / (vj.y - vi.y) + vi.x)) {
                inside = !inside;
            }
        }
        return inside;
    }
    
    distanceToPolygonEdge(point, vertices) {
        let minDistance = Infinity;
        for (let i = 0; i < vertices.length; i++) {
            const distance = this.getDistanceFromPointToLineSegment(point, vertices[i], vertices[(i + 1) % vertices.length]);
            minDistance = Math.min(minDistance, distance);
        }
        return minDistance;
    }
    
    getValidAngleRange() {
        const center = this.centerOfRotation;
        const boxPivot = this.redBoxPoint;
        const closedPivot = this.redClosedPoint;
        const openPivot = this.redOpenPoint;
        
        // Calculate angles from box pivot to closed and open positions
        const closedAngle = Math.atan2(
            closedPivot.y - boxPivot.y,
            closedPivot.x - boxPivot.x
        );
        const openAngle = Math.atan2(
            openPivot.y - boxPivot.y,
            openPivot.x - boxPivot.x
        );
        
        // Normalize angles to 0-2π range
        let normClosedAngle = (closedAngle + 2*Math.PI) % (2*Math.PI);
        let normOpenAngle = (openAngle + 2*Math.PI) % (2*Math.PI);
        
        // We want the arc that goes clockwise from closed to open
        // If open angle is counterclockwise from closed, add 2π to make it clockwise
        if (normOpenAngle > normClosedAngle) {
            normOpenAngle -= 2*Math.PI;
        }
        
        return {
            start: normClosedAngle,
            end: normOpenAngle,
            isClockwise: true  // Always clockwise from closed to open
        };
    }
    
    constrainAngleToValidRange(angle) {
        const range = this.getValidAngleRange();
        
        // Normalize input angle to 0-2π
        let normAngle = (angle + 2*Math.PI) % (2*Math.PI);
        
        // If angle is counterclockwise from start, subtract 2π to make it clockwise
        if (normAngle > range.start) {
            normAngle -= 2*Math.PI;
        }
        
        // Constrain to range (remember, end is less than start since we're going clockwise)
        return Math.max(range.end, Math.min(range.start, normAngle));
    }
    
    isValidRangeReachable() {
        return this.getMotion().reachable;
    }
    
    // Sweep the linkage from closed to open once and keep the results until a dimension or pivot
    // changes. The validity check, the warnings and the downloads all read from this, so they
    // don't depend on the animation having run.
    getMotion() {
        const key = JSON.stringify([
            this.height, this.width, this.depth, this.closedAngle, this.gap,
            this.redBoxPoint, this.blueBoxPoint, this.redClosedPoint, this.blueClosedPoint
        ]);
        if (!this.motion || this.motion.key !== key) {
            this.motion = { key, ...this.sweepMotion() };
        }
        return this.motion;
    }
    
    sweepMotion() {
        const range = this.getValidAngleRange();
        const fb = this.getFourBarConfig();
        const numSteps = 360;  // Check every 1 degrees or less
        const angleStep = (range.start - range.end) / numSteps;
        
        // Lid pivot positions at each step. Follow the blue lid pivot by continuity, as the
        // animation does, so we stay on one branch of the linkage
        const positions = [];
        let outputFollower = fb.outputFollower;
        let reachable = true;
        
        for (let i = 0; i <= numSteps; i++) {
            const angle = range.start - i * angleStep;
            const inputFollower = {
                x: fb.inputGround.x + Math.cos(angle) * fb.inputLength,
                y: fb.inputGround.y + Math.sin(angle) * fb.inputLength
            };
            
            const intersections = this.circleIntersection(
                inputFollower,
                fb.outputGround,
                fb.followerLength,
                fb.outputLength
            );
            
            if (intersections.length === 0) {
                reachable = false;
                break;
            }
            
            const [pos1, pos2] = intersections;
            outputFollower = this.distance(pos1, outputFollower) < this.distance(pos2, outputFollower) ? pos1 : pos2;
            positions.push({ red: inputFollower, blue: outputFollower });
        }
        
        // The open position can be on the other branch of the linkage, which a rigid linkage
        // can't move to, so check the lid actually finishes in the open position
        const tolerance = 0.01 * Math.max(this.height, this.width);
        reachable = reachable && this.distance(outputFollower, this.blueOpenPoint) < tolerance;
        
        // Closest the lower rod comes to the other rod's pivots, whose tall pins it has to pass
        const lower = this.getLowerRodColor();
        const upper = lower === 'red' ? 'blue' : 'red';
        let lowerRodClearance = Infinity;
        for (const pos of positions) {
            const rod = [this[lower + 'BoxPoint'], pos[lower]];
            lowerRodClearance = Math.min(
                lowerRodClearance,
                this.getDistanceFromPointToLineSegment(pos[upper], ...rod),
                this.getDistanceFromPointToLineSegment(this[upper + 'BoxPoint'], ...rod)
            );
        }
        
        return { reachable, range, angleStep, positions, lowerRodClearance };
    }
    
    // Grid points where the moving lid overlaps the box at some point of the motion, as "x,y" strings.
    // Worked out on first use, as it is the slowest part of the sweep.
    getCollisionPoints() {
        const motion = this.getMotion();
        if (motion.collisionPoints) return motion.collisionPoints;
        
        const points = new Set();
        const collidingSteps = [];
        const boxVertices = this.getBoxVertices();
        const closedLid = this.getClosedLidVertices();
        const step = this.detectionGridSize;
        const maxI = Math.floor(this.width / step + 1e-9);
        const maxJ = Math.floor(this.height / step + 1e-9);
        
        for (const pos of motion.positions) {
            const lid = closedLid.map(this.getLidTransform(pos.red, pos.blue));
            const bounds = this.getBoundingBox(lid);
            let colliding = false;
            
            // Only grid points inside the box's bounds and the lid's bounding box can be in both
            for (let i = Math.max(0, Math.ceil(bounds.minX / step)); i <= Math.min(maxI, Math.floor(bounds.maxX / step)); i++) {
                for (let j = Math.max(0, Math.ceil(bounds.minY / step)); j <= Math.min(maxJ, Math.floor(bounds.maxY / step)); j++) {
                    const point = { x: i * step, y: j * step };
                    if (this.isPointInPolygon(point, lid) && this.isPointInPolygon(point, boxVertices)) {
                        points.add(`${point.x},${point.y}`);
                        colliding = true;
                    }
                }
            }
            collidingSteps.push(colliding);
        }
        
        motion.collisionPoints = points;
        motion.collidingSteps = collidingSteps;
        return points;
    }
    
    // Whether the lid overlaps the box with the red rod at this angle
    isCollidingAtAngle(angle) {
        this.getCollisionPoints();
        const { range, angleStep, collidingSteps } = this.motion;
        const index = Math.round((range.start - angle) / angleStep);
        return Boolean(collidingSteps[Math.max(0, Math.min(collidingSteps.length - 1, index))]);
    }
    
    // The rod whose lid pivot is higher sits next to the box and lid on short pins; the other
    // rod rides above it on tall pins. The STL files, the warnings and the clearance check all use this.
    getLowerRodColor() {
        return this.redClosedPoint.y > this.blueClosedPoint.y ? 'red' : 'blue';
    }
    
    // Box pivots outside the box outline (or on its edge) need an arm or bracket to hold them
    isBoxPivotOutside(color) {
        return !this.isPointInPolygon(this[color + 'BoxPoint'], this.getBoxVertices());
    }
    
    // Get relative position of box pivots along their constraint lines
    getBoxPivotPositions() {
        if (!this.redBoxPoint || !this.blueBoxPoint || !this.centerOfRotation) {
            return null;
        }
        
        // Calculate relative positions as ratios along the perpendicular lines
        const redDx = this.redBoxPoint.x - this.centerOfRotation.x;
        const redDy = this.redBoxPoint.y - this.centerOfRotation.y;
        const redRatio = Math.sqrt(redDx * redDx + redDy * redDy) / this.height;
        
        const blueDx = this.blueBoxPoint.x - this.centerOfRotation.x;
        const blueDy = this.blueBoxPoint.y - this.centerOfRotation.y;
        const blueRatio = Math.sqrt(blueDx * blueDx + blueDy * blueDy) / this.height;
        
        // Calculate side using cross product of (closed->open) and (closed->boxpoint)
        const redV1 = {
            x: this.redOpenPoint.x - this.redClosedPoint.x,
            y: this.redOpenPoint.y - this.redClosedPoint.y
        };
        const redV2 = {
            x: this.redOpenPoint.x - this.redBoxPoint.x,
            y: this.redOpenPoint.y - this.redBoxPoint.y
        };
        const redSide = Math.sign(redV1.x * redV2.y - redV1.y * redV2.x);
        
        const blueV1 = {
            x: this.blueOpenPoint.x - this.blueClosedPoint.x,
            y: this.blueOpenPoint.y - this.blueClosedPoint.y
        };
        const blueV2 = {
            x: this.blueOpenPoint.x - this.blueBoxPoint.x,
            y: this.blueOpenPoint.y - this.blueBoxPoint.y
        };
        const blueSide = Math.sign(blueV1.x * blueV2.y - blueV1.y * blueV2.x);
        
        return {
            red: { ratio: redRatio, side: redSide },
            blue: { ratio: blueRatio, side: blueSide }
        };
    }
    
    setBoxPivotPositions(positions) {
        if (!positions || !this.redConstraintLine || !this.blueConstraintLine) {
            return;
        }
        
        const center = this.centerOfRotation;
        
        // Red box point
        const redDist = this.height * positions.red.ratio;
        const redSide = positions.red.side;
        
        // Update box point to stay on constraint line with correct distance and side
        this.redBoxPoint = {
            x: center.x - this.redConstraintLine.perpX * redDist * redSide,
            y: center.y - this.redConstraintLine.perpY * redDist * redSide
        };
        
        // Blue box point
        const blueDist = this.height * positions.blue.ratio;
        const blueSide = positions.blue.side;
        
        // Update box point to stay on constraint line with correct distance and side
        this.blueBoxPoint = {
            x: center.x - this.blueConstraintLine.perpX * blueDist * blueSide,
            y: center.y - this.blueConstraintLine.perpY * blueDist * blueSide
        };
        
        // Re-initialize four-bar linkage with new positions
        this.initializeFourBar();
    }
    
    // Keep a lid pivot where it was if it is still on the lid, otherwise move it to the nearest point on the lid
    tryPreserveLidPivot(color, prevPoint) {
        const lidVertices = this.getClosedLidVertices();
        const point = this.isPointInOrOnPolygon(prevPoint, lidVertices) ?
            prevPoint : this.findNearestPointInPolygon(prevPoint, lidVertices);
        
        if (color === 'red') {
            this.redClosedPoint = point;
            this.updateRedOpenPoint();
        } else {
            this.blueClosedPoint = point;
            this.updateBlueOpenPoint();
        }
    }
    
    // Get bounding box for a set of points
    getBoundingBox(points) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        
        for (const p of points) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
        }
        
        return { minX, minY, maxX, maxY };
    }
    
    // Find the nearest point inside or on the boundary of a polygon
    findNearestPointInPolygon(point, vertices) {
        let minDist = Infinity;
        let nearestPoint = null;
        
        // Check each edge of the polygon
        for (let i = 0; i < vertices.length; i++) {
            const start = vertices[i];
            const end = vertices[(i + 1) % vertices.length];
            
            // Project point onto line segment
            const projected = this.projectPointOntoLineSegment(point, start, end);
            const dist = this.distance(point, projected);
            
            if (dist < minDist) {
                minDist = dist;
                nearestPoint = projected;
            }
        }
        
        return nearestPoint;
    }
    
    // Get lid pivot positions
    getLidPivotPositions() {
        if (!this.redClosedPoint || !this.blueClosedPoint) return null;
        return {
            redClosed: {...this.redClosedPoint},
            blueClosed: {...this.blueClosedPoint}
        };
    }
    
    // Set lid pivot positions
    setLidPivotPositions(positions) {
        if (!positions) return;
        if (positions.redClosed) {
            this.tryPreserveLidPivot('red', positions.redClosed);
        }
        if (positions.blueClosed) {
            this.tryPreserveLidPivot('blue', positions.blueClosed);
        }
    }
    
    // Get the bounding box for the template, with margin
    // Note: We intentionally only include box pivot points and closed pivot points,
    // NOT the open pivot points, box vertices, or lid vertices. This is because
    // the template only needs to show where to drill holes for the pivot points
    // in their closed position.
    getTemplateBounds() {
        // Get just the four pivot points
        const points = [
            this.redBoxPoint,
            this.blueBoxPoint,
            this.redClosedPoint,
            this.blueClosedPoint
        ];
        
        // Find min/max coordinates
        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;
        
        for (const p of points) {
            if (!p) continue;  // Skip any null points
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
        }
        
        // Add margin of 25% of the width/height
        const width = maxX - minX;
        const height = maxY - minY;
        const margin = Math.max(width, height) * 0.1;  // Use larger dimension for margin
        
        return {
            minX: minX - margin,
            minY: minY - margin,
            maxX: maxX + margin,
            maxY: maxY + margin,
            width: width + 2 * margin,
            height: height + 2 * margin
        };
    }

    getMovingLidVertices() {
        return this.movingLidVertices;
    }
    
    // Make one rod the same length as the other by moving its box pivot along its constraint line.
    // With the closed pivot at distance r from the centre of rotation and the box pivot at signed
    // distance s along the perpendicular line, the rod length is sqrt(r^2 + s^2), so s follows exactly.
    // Returns false if the rod cannot be that short.
    matchLinkLength(color) {
        const other = color === 'red' ? 'blue' : 'red';
        const targetLength = this.distance(this[other + 'BoxPoint'], this[other + 'ClosedPoint']);
        const r = this.distance(this[color + 'ClosedPoint'], this.centerOfRotation);
        
        if (targetLength < r) return false;
        
        // Keep the box pivot on the same side of the centre of rotation
        const side = this.getBoxPointDistance(color) < 0 ? -1 : 1;
        this.setBoxPointFromDistance(color, side * Math.sqrt(targetLength ** 2 - r ** 2));
        return true;
    }
    
    // Make the rods the same length when the setting is switched on or the box changes. Tries matching
    // either rod, first keeping each box pivot on its side of the centre of rotation, then flipping it,
    // and prefers a result where the lid can still open. Returns false, changing nothing, if no rod can match.
    equaliseLinkLengths() {
        const original = this.savePivots();
        let firstMatch = null;

        for (const [color, flip] of [['blue', false], ['red', false], ['blue', true], ['red', true]]) {
            this.restorePivots(original);
            if (flip) {
                this.setBoxPointFromDistance(color, -this.getBoxPointDistance(color));
            }
            if (!this.matchLinkLength(color)) continue;
            if (this.isValidRangeReachable()) return true;
            firstMatch = firstMatch || this.savePivots();
        }

        this.restorePivots(firstMatch || original);
        return firstMatch !== null;
    }

    // Copy of the four pivot positions, for undoing a move
    savePivots() {
        return {
            redBoxPoint: {...this.redBoxPoint},
            blueBoxPoint: {...this.blueBoxPoint},
            redClosedPoint: {...this.redClosedPoint},
            blueClosedPoint: {...this.blueClosedPoint}
        };
    }
    
    restorePivots(saved) {
        Object.assign(this, saved);
        this.updateRedOpenPoint();
        this.updateBlueOpenPoint();
        this.updateConstraintLines();
    }
    
    // Get the signed distance of a box point along its constraint line
    getBoxPointDistance(type) {
        const center = this.centerOfRotation;
        const line = type === 'red' ? this.redConstraintLine : this.blueConstraintLine;
        const point = type === 'red' ? this.redBoxPoint : this.blueBoxPoint;
        
        if (!center || !line || !point) return 0;
        
        // Vector from center to point
        const dx = point.x - center.x;
        const dy = point.y - center.y;
        
        // Project onto perpendicular direction to get signed distance
        return dx * line.perpX + dy * line.perpY;
    }
    
    // Set a box point position given a signed distance along its constraint line
    setBoxPointFromDistance(type, distance) {
        const center = this.centerOfRotation;
        const line = type === 'red' ? this.redConstraintLine : this.blueConstraintLine;
        
        if (!center || !line) return;
        
        // Set point position using perpendicular vector
        const point = {
            x: center.x + line.perpX * distance,
            y: center.y + line.perpY * distance
        };
        
        if (type === 'red') {
            this.redBoxPoint = point;
            this.updateRedOpenPoint();
        } else {
            this.blueBoxPoint = point;
            this.updateBlueOpenPoint();
        }
    }

    // The bottom-left corner of the closed lid, which all template measurements are taken from.
    // It is the bottom-left corner of the box too, unless the lid's end is a triangle.
    getTemplateOrigin() {
        const left = this.getClosedLidVertices().filter(v => Math.abs(v.x) < 1e-9);
        return { x: 0, y: Math.min(...left.map(v => v.y)) };
    }

    // Everything needed to build the hinge, for the template exports. All points are measured
    // from the bottom-left corner of the closed lid, with x to the right (towards the back) and y up.
    getMeasurements() {
        const origin = this.getTemplateOrigin();
        const fromOrigin = (p) => ({ x: p.x - origin.x, y: p.y - origin.y });

        return {
            origin,
            height: this.height,
            width: this.width,
            depth: this.depth,
            angleDegrees: this.closedAngle * 180 / Math.PI,
            gap: this.gap,
            boxVertices: this.getBoxVertices().map(fromOrigin),
            lidVertices: this.getClosedLidVertices().map(fromOrigin),
            pivots: {
                red: {
                    box: fromOrigin(this.redBoxPoint),
                    lid: fromOrigin(this.redClosedPoint),
                    boxPivotOutside: this.isBoxPivotOutside('red')
                },
                blue: {
                    box: fromOrigin(this.blueBoxPoint),
                    lid: fromOrigin(this.blueClosedPoint),
                    boxPivotOutside: this.isBoxPivotOutside('blue')
                }
            },
            lowerRod: this.getLowerRodColor(),
            rods: {
                red: this.distance(this.redBoxPoint, this.redClosedPoint),
                blue: this.distance(this.blueBoxPoint, this.blueClosedPoint)
            }
        };
    }
}
