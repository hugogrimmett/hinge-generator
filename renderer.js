class BoxRenderer {
    constructor(canvas, h, w, d, alpha, g) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        
        // Create geometry
        this.geometry = new BoxGeometry(h, w, d, alpha, g);
        
        // The canvas width and height set by the page are the drawing size; setCanvasSize()
        // gives it enough pixels to stay sharp at its size on screen
        this.setCanvasSize(canvas.width, canvas.height);
        
        // Set up interaction state
        this.isDragging = false;
        this.selectedPoint = null;
        this.isTouchDevice = 'ontouchstart' in window;  // Detect touch device
        
        // Set up event listeners
        this.canvas.addEventListener('mousedown', this.handleMouseDown.bind(this));
        this.canvas.addEventListener('mousemove', this.handleMouseMove.bind(this));
        this.canvas.addEventListener('mouseup', this.handleMouseUp.bind(this));
        this.canvas.addEventListener('mouseleave', this.handleMouseUp.bind(this));
        
        // Add touch event listeners
        this.canvas.addEventListener('touchstart', this.handleTouchStart.bind(this), { passive: false });
        this.canvas.addEventListener('touchmove', this.handleTouchMove.bind(this), { passive: false });
        this.canvas.addEventListener('touchend', this.handleTouchEnd.bind(this));
        this.canvas.addEventListener('touchcancel', this.handleTouchEnd.bind(this));
        
        // Add template generation button listener
        const generateButton = document.getElementById('generateTemplateButton');
        if (generateButton) {
            generateButton.addEventListener('click', () => {
                // Collection of warnings
                const warnings = [];
                
                // Check if the current configuration is valid
                if (!this.geometry.isValidRangeReachable()) {
                    warnings.push("The lid cannot reach the open position with the current configuration. Try adjusting the pivot points.");
                }
                
                // Check if there are any collisions in the current animation
                if (this.geometry.getCollisionPoints().size > 0) {
                    warnings.push("The lid collides with the box during opening/closing. Adjust the pivot points to prevent collision.");
                }
                
                const generate = () => {
                    this.generateTemplate().catch(error => {
                        console.error('Error generating template:', error);
                        window.showNotification('Error', ['Error generating template: ' + error.message]);
                    });
                };
                
                // If there are warnings, show the modal
                if (warnings.length > 0) {
                    // This function will be called if the user clicks "Generate Template"
                    window.showWarningModal(warnings, generate, 'Download template');
                } else {
                    // No warnings, generate template directly
                    generate();
                }
            });
        }
        
        // Add link length constraint checkbox listener
        const constrainLinkLengthsCheckbox = document.getElementById('constrainLinkLengths');
        if (constrainLinkLengthsCheckbox) {
            constrainLinkLengthsCheckbox.addEventListener('change', (e) => {
                this.geometry.constrainLinkLengths = e.target.checked;
                if (e.target.checked) {
                    if (!this.geometry.equaliseLinkLengths()) {
                        e.target.checked = false;
                        this.geometry.constrainLinkLengths = false;
                        return;
                    }
                    
                    this.stopAnimation();
                    this.geometry.initializeFourBar();
                    this.draw();
                    window.updateUrl();
                }
            });
        }
        
        // Animation state
        this.geometry.isAnimating = true;
        this.animationTime = 0;
        this.animationDuration = 2500;  // 2 seconds for a full cycle
        this.lastTimestamp = null;
        
        // Initialize geometry and draw
        this.geometry.initializeFourBar();
        
        // Start animation if configuration is valid
        if (this.geometry.isValidRangeReachable()) {
            this.startAnimation();
        } else {
            this.draw();
        }
        
        // Help text state
        this.helpTextOpacity = 1;
        this.showHelpText = true;
        this.lastInteractionTime = 0;
    }
    
    updateParameters(h, w, d, alpha, g) {
        // Store current pivot positions
        const boxPivotPositions = this.geometry.getBoxPivotPositions();
        const lidPivotPositions = this.geometry.getLidPivotPositions();
        
        // Create new geometry with updated parameters, keeping the link length setting
        const constrainLinkLengths = this.geometry.constrainLinkLengths;
        this.geometry = new BoxGeometry(h, w, d, alpha, g);
        this.geometry.constrainLinkLengths = constrainLinkLengths;
        
        // Initialize center of rotation first since it only depends on the box geometry, not the pivot positions
        this.geometry.centerOfRotation = {  
            x: (w - g)/2,
            y: h
        };
        
        // Initialize pivot points (which will use the new COR)
        this.geometry.initializePivotPoints();

        // Then restore lid pivot positions first
        if (lidPivotPositions) {
            this.geometry.setLidPivotPositions(lidPivotPositions);
        }
      
        // Then update the constraint lines since they depend on the lid pivot positions
        this.geometry.updateConstraintLines();        
        
        // Update closed points based on new lid pivot positions and constraint lines
        this.geometry.updateRedOpenPoint();
        this.geometry.updateBlueOpenPoint();
        
        // Finally, restore box pivot positions which are dependent on all the rest
        if (boxPivotPositions) {
            this.geometry.setBoxPivotPositions(boxPivotPositions);
        }
        
        // Resizing the box changes the rod lengths, so make them equal again if required
        if (constrainLinkLengths) {
            this.geometry.equaliseLinkLengths();
        }
        
        this.updateViewport();
        
        // Then recompute four-bar linkage configuration
        this.geometry.initializeFourBar();
        
        // Stop any existing animation
        this.stopAnimation();
        
        // Check if configuration is valid and start animation if it is
        if (this.geometry.isValidRangeReachable()) {
            this.geometry.fourBarConfig = this.geometry.getFourBarConfig();  // Get fresh config
            this.startAnimation();
        } else {
            this.draw();  // Only draw if we're not starting animation
        }
    }
    
    // Size the drawing area in canvas units, and give the canvas one pixel per device pixel
    // at its current size on screen
    setCanvasSize(width, height) {
        const rect = this.canvas.getBoundingClientRect();
        const pixelsPerUnit = (rect.width > 0 ? rect.width / width : 1) * (window.devicePixelRatio || 1);
        
        this.canvas.width = Math.round(width * pixelsPerUnit);
        this.canvas.height = Math.round(height * pixelsPerUnit);
        this.ctx.setTransform(pixelsPerUnit, 0, 0, pixelsPerUnit, 0, 0);
        
        this.displayWidth = width;
        this.displayHeight = height;
        this.updateViewport();
    }
    
    // Fit the box, with room for the open lid, in the drawing area
    updateViewport() {
        const h = this.geometry.height;
        const w = this.geometry.width;
        const margin = Math.max(h, w) * 0.1;  // 10% margin
        this.viewportBounds = {
            left: -margin,
            right: w + margin,
            bottom: -margin,
            top: 2.4 * h + margin  // Need space for open lid
        };
        
        // Calculate scale to fit viewport in canvas
        const viewportWidth = this.viewportBounds.right - this.viewportBounds.left;
        const viewportHeight = this.viewportBounds.top - this.viewportBounds.bottom;
        
        this.scale = Math.min(
            this.displayWidth * 0.9 / viewportWidth,
            this.displayHeight * 0.9 / viewportHeight
        );
        
        this.offset = {
            x: this.displayWidth / 2,
            y: this.displayHeight / 2
        };
    }
    
    // Collisions are only shown once a pivot is let go, for a lid that can open
    hasCollisions() {
        return !this.isDragging && this.geometry.isValidRangeReachable() && this.geometry.getCollisionPoints().size > 0;
    }
    
    // Transform a point from world coordinates to screen coordinates
    transform(point) {
        if (!point || typeof point.x !== 'number' || typeof point.y !== 'number') {
            console.error('Invalid point:', point);
            throw new Error('Invalid point coordinates');
        }
        const viewportWidth = this.viewportBounds.right - this.viewportBounds.left;
        const viewportHeight = this.viewportBounds.top - this.viewportBounds.bottom;
        
        return {
            x: this.offset.x + (point.x - this.viewportBounds.left - viewportWidth/2) * this.scale,
            y: this.offset.y - (point.y - this.viewportBounds.bottom - viewportHeight/2) * this.scale
        };
    }
    
    // Transform a point from screen coordinates to world coordinates
    inverseTransform(point) {
        const viewportWidth = this.viewportBounds.right - this.viewportBounds.left;
        const viewportHeight = this.viewportBounds.top - this.viewportBounds.bottom;
        
        return {
            x: (point.x - this.offset.x) / this.scale + this.viewportBounds.left + viewportWidth/2,
            y: -(point.y - this.offset.y) / this.scale + this.viewportBounds.bottom + viewportHeight/2
        };
    }
    
    // Draw a circle at a point
    drawCircle(point, radius, color, fill = true) {
        const ctx = this.ctx;
        const tp = this.transform(point);
        const actualRadius = radius * (this.isTouchDevice ? 2 : 1.3);  // Larger radius for touch devices

        // Draw highlight for interactive points
        if ((color === 'red' || color === 'blue') && this.isTouchDevice) {
            ctx.beginPath();
            ctx.arc(tp.x, tp.y, actualRadius + 8, 0, Math.PI * 2);
            ctx.fillStyle = `${color === 'red' ? '#ff6666' : '#4d94ff'}22`;  // Very light highlight
            ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(tp.x, tp.y, actualRadius, 0, Math.PI * 2);
        if (fill) {
            ctx.fillStyle = color === 'red' ? '#ff6666' : color === 'blue' ? '#4d94ff' : color;  // More vibrant
            ctx.fill();
        } else {
            ctx.strokeStyle = color === 'red' ? '#ff6666' : color === 'blue' ? '#4d94ff' : color;  // More vibrant
            ctx.stroke();
        }
    }
    
    // Draw text at a point
    drawText(text, point, color) {
        const ctx = this.ctx;
        const tp = this.transform(point);
        
        // Make font size responsive to canvas width
        const baseFontSize = Math.min(14, this.displayWidth / 40);
        ctx.font = `${baseFontSize}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        
        // Adjust vertical spacing based on canvas size
        const verticalOffset = Math.min(20, this.displayWidth / 30);
        ctx.fillText(text, tp.x, tp.y - verticalOffset);
    }
    
    // Draw box outline
    drawBox() {
        const ctx = this.ctx;
        const vertices = this.geometry.getBoxVertices();
        
        ctx.beginPath();
        const first = this.transform(vertices[0]);
        ctx.moveTo(first.x, first.y);
        
        for (let i = 1; i < vertices.length; i++) {
            const point = this.transform(vertices[i]);
            ctx.lineTo(point.x, point.y);
        }
        
        ctx.closePath();
        ctx.fillStyle = 'rgba(200, 200, 200, 0.1)';
        ctx.fill();
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 2;
        ctx.stroke();
    }
    
    // Draw lid with optional collision highlighting
    drawLid(vertices, color, isMovingLid = false) {
        if (!vertices || vertices.length === 0) return;
        
        const isColliding = isMovingLid && this.geometry.fourBarConfig &&
            this.geometry.isCollidingAtAngle(this.geometry.fourBarConfig.inputAngle);
        
        this.ctx.save();
        this.ctx.beginPath();
        
        const first = this.transform(vertices[0]);
        this.ctx.moveTo(first.x, first.y);
        
        for (let i = 1; i < vertices.length; i++) {
            const point = this.transform(vertices[i]);
            this.ctx.lineTo(point.x, point.y);
        }
        
        this.ctx.closePath();
        this.ctx.fillStyle = isColliding ? 'rgba(255, 0, 0, 0.3)' : 'rgba(200, 200, 200, 0.1)';
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 2;
        this.ctx.fill();
        this.ctx.stroke();
        this.ctx.restore();
    }
    
    // Draw connection line
    drawConnectionLine(line, color) {
        const ctx = this.ctx;
        
        const closedPoint = this.transform(line.closedPoint);
        const openPoint = this.transform(line.openPoint);
        
        // Reset line dash
        ctx.setLineDash([]);
        
        // Draw perpendicular line from box pivot point directly to center of rotation
        ctx.beginPath();
        ctx.setLineDash([2, 2]);  // Dotted line
        ctx.strokeStyle = color === 'red' ? '#ff8080' : color === 'blue' ? '#80b3ff' : `${color}33`;  // Lighter but still vibrant
        
        const boxPoint = this.transform(line.boxPoint);
        
        // Get center of rotation (now stored directly in the constraint line)
        const centerOfRotation = this.transform(line.perpStart); // Using perpStart which now contains the center
        
        // Draw perpendicular line from box point directly to center of rotation
        ctx.moveTo(boxPoint.x, boxPoint.y);
        ctx.lineTo(centerOfRotation.x, centerOfRotation.y);
        ctx.stroke();
        ctx.setLineDash([]);  // Reset dash
        
        // Draw thick connecting lines
        ctx.lineWidth = 3;
        ctx.strokeStyle = color === 'red' ? '#ff6666' : color === 'blue' ? '#4d94ff' : color;  // More vibrant
        
        // Draw dashed line from box point to open point
        ctx.beginPath();
        ctx.setLineDash([8, 8]);  // Larger dashes for thicker line
        // const openPoint = this.transform(line.openPoint);
        ctx.moveTo(boxPoint.x, boxPoint.y);
        ctx.lineTo(openPoint.x, openPoint.y);
        ctx.stroke();
        
        // Draw solid line from box point to closed point
        ctx.beginPath();
        ctx.setLineDash([]);  // Reset to solid line
        // const closedPoint = this.transform(line.closedPoint);
        ctx.moveTo(boxPoint.x, boxPoint.y);
        ctx.lineTo(closedPoint.x, closedPoint.y);
        ctx.stroke();
        
        // Reset line style
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
    }
    
    // Draw red connection line
    drawRedConnectionLine() {
        const line = this.geometry.getRedConnectionLine();
        if (line) this.drawConnectionLine(line, 'red');
    }
    
    // Draw blue connection line
    drawBlueConnectionLine() {
        const line = this.geometry.getBlueConnectionLine();
        if (line) this.drawConnectionLine(line, 'blue');
    }
    
    // Draw warning text
    drawWarningText() {
        if (this.hasCollisions()) {
            this.ctx.save();
            this.ctx.font = '18px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';  // Larger and bold
            this.ctx.fillStyle = '#ff0000';  // Bright red
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'top';
            this.ctx.fillText('Collision detected!', this.displayWidth / 2, 10);
            this.ctx.fillText('Try moving the red and blue pivot points.', this.displayWidth / 2, 35);
            this.ctx.restore();
        }
    }
    
    // Draw everywhere the lid overlaps the box during the motion
    drawCollisionArea() {
        this.ctx.save();
        if (this.hasCollisions()) {
            this.ctx.fillStyle = 'rgba(255, 0, 0, 0.3)';  // Semi-transparent red
            for (const pixelStr of this.geometry.getCollisionPoints()) {
                const [x, y] = pixelStr.split(',').map(Number);
                const point = this.transform({x, y});
                const displayPixelSize = this.transform({x: this.geometry.detectionGridSize, y: 0}).x - this.transform({x: 0, y: 0}).x;
                this.ctx.fillRect(
                    point.x - displayPixelSize/2,
                    point.y - displayPixelSize/2,
                    displayPixelSize,
                    displayPixelSize
                );
            }
        }

        this.ctx.restore();
    }
    
    // Draw rod length feedback
    drawRodLengthFeedback() {
        const redLine = this.geometry.getRedConnectionLine();
        const blueLine = this.geometry.getBlueConnectionLine();
        
        // Draw length for both rods
        if (redLine) {
            this.drawRodLength(redLine.boxPoint, redLine.closedPoint, 'red');
        }
        
        if (blueLine) {
            this.drawRodLength(blueLine.boxPoint, blueLine.closedPoint, 'blue');
        }
    }
    
    // Draw the length of a rod
    drawRodLength(point1, point2, color) {
        const ctx = this.ctx;
        const length = this.geometry.distance(point1, point2);
        
        // Format length to 2 decimal places without units
        const formattedLength = length.toFixed(2);
        
        // Calculate midpoint and angle of the rod
        const midpoint = {
            x: (point1.x + point2.x) / 2,
            y: (point1.y + point2.y) / 2
        };
        
        // Calculate angle in world coordinates
        const dx = point2.x - point1.x;
        const dy = point2.y - point1.y;
        
        // Transform points to screen coordinates to get the correct angle
        const p1Screen = this.transform(point1);
        const p2Screen = this.transform(point2);
        const angleScreen = Math.atan2(p2Screen.y - p1Screen.y, p2Screen.x - p1Screen.x);
        
        // Draw the text
        ctx.save();
        const transformedMidpoint = this.transform(midpoint);
        ctx.translate(transformedMidpoint.x, transformedMidpoint.y);
        ctx.rotate(angleScreen + Math.PI); // Add 180 degrees (PI radians) to flip the text
        
        // Draw background for better visibility
        ctx.font = '14px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
        const textWidth = ctx.measureText(formattedLength).width;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.fillRect(-textWidth/2 - 4, -10, textWidth + 8, 20);
        
        // Draw text
        ctx.fillStyle = color === 'red' ? '#ff6666' : '#4d94ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(formattedLength, 0, 0);
        ctx.restore();
    }
    
    // Main draw function
    draw() {
        const ctx = this.ctx;
        // Clear with white background
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, this.displayWidth, this.displayHeight);
        
        // Check if current configuration is valid and draw error background if not
        const isValid = this.geometry.isValidRangeReachable();
        if (!isValid) {
            // Add a light pink overlay for error state
            ctx.fillStyle = 'rgba(255, 235, 235, 1)';
            ctx.fillRect(0, 0, this.displayWidth, this.displayHeight);
        }
        
        // Draw box outline
        this.drawBox();
        
        // Draw lid in both positions
        this.drawLid(this.geometry.getClosedLidVertices(), 'black');
        this.drawLid(this.geometry.getOpenLidVertices(), 'black');
        
        // Draw moving lid if available and animating
        const movingLidVertices = this.geometry.getMovingLidVertices();
        if (movingLidVertices && this.geometry.isAnimating) {
            this.drawLid(movingLidVertices, '#66c2a588', true);  // Semi-transparent teal
        }
        
        // Draw labels
        ctx.font = '14px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
        ctx.fillStyle = 'black';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        
        // Closed lid label
        const closedLidVertices = this.geometry.getClosedLidVertices();
        const closedLidCenter = this.transform({
            x: (closedLidVertices[0].x + closedLidVertices[1].x) / 6,
            y: (closedLidVertices[0].y + closedLidVertices[2].y) * 2 / 3
        });
        ctx.fillText('closed lid', closedLidCenter.x, closedLidCenter.y);
        
        // Open lid label
        const openLidVertices = this.geometry.getOpenLidVertices();
        const openLidCenter = this.transform({
            x: (openLidVertices[0].x + openLidVertices[1].x) / 2,
            y: (openLidVertices[2].y + openLidVertices[1].y) / 2
        });
        ctx.fillText('open lid', openLidCenter.x, openLidCenter.y);
        
        if (!isValid) {
            // Show error message with responsive font size and line wrapping
            this.ctx.font = '18px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';  // Larger and bold
            this.ctx.fillStyle = '#ff0000';  // Bright red
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'top';
            
            this.ctx.fillText('Lid cannot reach open position!', this.displayWidth / 2, 10);
            this.ctx.fillText('Try moving the red and blue pivot points.', this.displayWidth / 2, 35);
            
            // Stop any existing animation
            this.stopAnimation();
        } else if (!this.isDragging && !this.animationId && this.geometry.isValidRangeReachable()) {
            // Only start animation if valid and not already animating
            this.startAnimation();
        }
        
        // Draw four-bar linkage if initialized and animating
        const fb = this.geometry.fourBarConfig;
        
        if (fb && this.geometry.isAnimating) {
            // Draw ground line
            ctx.beginPath();
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 2;
            const groundStart = this.transform(fb.inputGround);
            const groundEnd = this.transform(fb.outputGround);
            ctx.moveTo(groundStart.x, groundStart.y);
            ctx.lineTo(groundEnd.x, groundEnd.y);
            ctx.stroke();
            
            // Draw input link
            ctx.beginPath();
            ctx.strokeStyle = 'black';
            ctx.lineWidth = 2;
            const inputFollower = this.transform(fb.inputFollower);
            ctx.moveTo(groundStart.x, groundStart.y);
            ctx.lineTo(inputFollower.x, inputFollower.y);
            ctx.stroke();
            
            // Draw follower link
            ctx.beginPath();
            ctx.strokeStyle = 'black';
            ctx.lineWidth = 2;
            const outputFollower = this.transform(fb.outputFollower);
            ctx.moveTo(inputFollower.x, inputFollower.y);
            ctx.lineTo(outputFollower.x, outputFollower.y);
            ctx.stroke();
            
            // Draw output link
            ctx.beginPath();
            ctx.strokeStyle = 'black';
            ctx.lineWidth = 2;
            ctx.moveTo(groundEnd.x, groundEnd.y);
            ctx.lineTo(outputFollower.x, outputFollower.y);
            ctx.stroke();
        }
        
        // Draw connection lines
        this.drawRedConnectionLine();
        this.drawBlueConnectionLine();
        
        // Draw points
        const redLine = this.geometry.getRedConnectionLine();
        const blueLine = this.geometry.getBlueConnectionLine();
        
        if (redLine) {
            this.drawCircle(redLine.closedPoint, 5, 'red');
            this.drawCircle(redLine.openPoint, 5, 'red');
            this.drawCircle(redLine.boxPoint, 5, 'red');
        }
        
        if (blueLine) {
            this.drawCircle(blueLine.closedPoint, 5, 'blue');
            this.drawCircle(blueLine.openPoint, 5, 'blue');
            this.drawCircle(blueLine.boxPoint, 5, 'blue');
        }

        // Draw rod length feedback if any pivot is being dragged
        if (this.isDragging && this.selectedPoint) {
            this.drawRodLengthFeedback();
        }

        // Draw warning text
        this.drawWarningText();
        
        // Draw help text if needed and no error
        if (this.helpTextOpacity > 0 && isValid) {
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = '18px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
            
            // Draw help text in parts to color specific words
            const text1 = 'Try moving the ';
            const text2 = 'blue';
            const text3 = ' and ';
            const text4 = 'red';
            const text5 = ' pivot points';
            
            // Measure text widths for positioning
            const width1 = ctx.measureText(text1).width;
            const width2 = ctx.measureText(text2).width;
            const width3 = ctx.measureText(text3).width;
            const width4 = ctx.measureText(text4).width;
            const totalWidth = width1 + width2 + width3 + width4 + ctx.measureText(text5).width;
            
            // Calculate start position to center everything
            const startX = this.displayWidth / 2 - totalWidth / 2;
            
            // Draw each part with appropriate color
            ctx.fillStyle = `rgba(0, 0, 0, ${this.helpTextOpacity})`;
            ctx.fillText(text1, startX + width1/2, 60);
            
            ctx.fillStyle = '#80b3ff';
            ctx.globalAlpha = this.helpTextOpacity;
            ctx.fillText(text2, startX + width1 + width2/2, 60);
            
            ctx.fillStyle = `rgba(0, 0, 0, ${this.helpTextOpacity})`;
            ctx.fillText(text3, startX + width1 + width2 + width3/2, 60);
            
            ctx.fillStyle = '#ff8080';
            ctx.globalAlpha = this.helpTextOpacity;
            ctx.fillText(text4, startX + width1 + width2 + width3 + width4/2, 60);
            
            ctx.fillStyle = `rgba(0, 0, 0, ${this.helpTextOpacity})`;
            ctx.fillText(text5, startX + width1 + width2 + width3 + width4 + ctx.measureText(text5).width/2, 60);
            
            // Draw second line normally
            ctx.fillText('to see how it affects the motion of the lid', this.displayWidth / 2, 85);
            ctx.restore();
            
            // Fade out if we're no longer showing or there are collision points
            if (!this.showHelpText && Date.now() - this.lastInteractionTime > 300 || this.hasCollisions()) {
                this.helpTextOpacity = Math.max(0, this.helpTextOpacity - 0.05); // Slower fade
            }
        }

        // Draw collision area
        this.drawCollisionArea();
        
    }
    
    // Mouse event handlers
    handleMouseDown(e) {
        // Hide help text on first interaction
        if (this.showHelpText) {
            this.showHelpText = false;
            this.lastInteractionTime = Date.now();
        }
        
        const point = this.getMousePoint(e);
        const hitArea = this.isTouchDevice ? 20 / this.scale : 10 / this.scale;  // Larger hit area for touch
        
        // Stop animation when starting to drag
        this.stopAnimation();
        
        // Check red points
        if (this.geometry.isPointNearRedOpenPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'red-open';
        } else if (this.geometry.isPointNearRedClosedPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'red-closed';
        } else if (this.geometry.isPointNearRedBoxPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'red-box';
        }
        // Check blue points
        else if (this.geometry.isPointNearBlueOpenPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'blue-open';
        } else if (this.geometry.isPointNearBlueClosedPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'blue-closed';
        } else if (this.geometry.isPointNearBlueBoxPoint(point, hitArea)) {
            this.isDragging = true;
            this.selectedPoint = 'blue-box';
        }
    }
    
    handleMouseMove(e) {
        const point = this.getMousePoint(e);
        
        if (!this.isDragging) return;
        
        // Handle existing point dragging
        const [color, pointType] = this.selectedPoint.split('-');
        const center = this.geometry.getCenterOfRotation();
        
        if (color === 'red') {
            if (pointType === 'closed') {
                this.geometry.moveRedClosedPoint(point);
            } else if (pointType === 'open') {
                // For open point, move the closed point to the opposite position
                const dx = point.x - center.x;
                const dy = point.y - center.y;
                this.geometry.moveRedClosedPoint({
                    x: center.x - dx,
                    y: center.y - dy
                });
            } else if (pointType === 'box') {
                this.geometry.moveRedBoxPoint(point);
            }
        } else { // blue
            if (pointType === 'closed') {
                this.geometry.moveBlueClosedPoint(point);
            } else if (pointType === 'open') {
                // For open point, move the closed point to the opposite position
                const dx = point.x - center.x;
                const dy = point.y - center.y;
                this.geometry.moveBlueClosedPoint({
                    x: center.x - dx,
                    y: center.y - dy
                });
            } else if (pointType === 'box') {
                this.geometry.moveBlueBoxPoint(point);
            }
        }
        
        // Re-initialize four-bar after pivot points move
        this.geometry.initializeFourBar();
        
        this.draw();
    }
    
    handleMouseUp() {
        if (this.isDragging) {
            this.isDragging = false;
            this.selectedPoint = null;
            
            // Update URL with final position
            window.updateUrl();
            
            // Check if configuration is valid and start animation if it is
            if (this.geometry.isValidRangeReachable()) {
                this.startAnimation();
            }
        }
    }
    
    // Touch event handlers
    getTouchPoint(touch) {
        const rect = this.canvas.getBoundingClientRect();
        
        // Convert to model coordinates
        return this.inverseTransform({
            x: (touch.clientX - rect.left) * (this.displayWidth / rect.width),
            y: (touch.clientY - rect.top) * (this.displayHeight / rect.height)
        });
    }

    handleTouchStart(e) {
        e.preventDefault(); // Prevent scrolling while touching pivot points
        if (e.touches.length === 1) {
            const point = this.getTouchPoint(e.touches[0]);
            const hitArea = 20 / this.scale;  // Larger hit area for touch
            
            // Hide help text on first interaction
            if (this.showHelpText) {
                this.showHelpText = false;
                this.lastInteractionTime = Date.now();
            }
            
            // Stop animation when starting to drag
            this.stopAnimation();
            
            // Check red points
            if (this.geometry.isPointNearRedOpenPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'red-open';
            } else if (this.geometry.isPointNearRedClosedPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'red-closed';
            } else if (this.geometry.isPointNearRedBoxPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'red-box';
            }
            // Check blue points
            else if (this.geometry.isPointNearBlueOpenPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'blue-open';
            } else if (this.geometry.isPointNearBlueClosedPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'blue-closed';
            } else if (this.geometry.isPointNearBlueBoxPoint(point, hitArea)) {
                this.isDragging = true;
                this.selectedPoint = 'blue-box';
            }
        }
    }

    handleTouchMove(e) {
        e.preventDefault(); // Prevent scrolling while dragging
        if (e.touches.length === 1 && this.isDragging) {
            const point = this.getTouchPoint(e.touches[0]);
            
            // Handle existing point dragging
            const [color, pointType] = this.selectedPoint.split('-');
            const center = this.geometry.getCenterOfRotation();
            
            if (color === 'red') {
                if (pointType === 'closed') {
                    this.geometry.moveRedClosedPoint(point);
                } else if (pointType === 'open') {
                    // For open point, move the closed point to the opposite position
                    const dx = point.x - center.x;
                    const dy = point.y - center.y;
                    this.geometry.moveRedClosedPoint({
                        x: center.x - dx,
                        y: center.y - dy
                    });
                } else if (pointType === 'box') {
                    this.geometry.moveRedBoxPoint(point);
                }
            } else { // blue
                if (pointType === 'closed') {
                    this.geometry.moveBlueClosedPoint(point);
                } else if (pointType === 'open') {
                    // For open point, move the closed point to the opposite position
                    const dx = point.x - center.x;
                    const dy = point.y - center.y;
                    this.geometry.moveBlueClosedPoint({
                        x: center.x - dx,
                        y: center.y - dy
                    });
                } else if (pointType === 'box') {
                    this.geometry.moveBlueBoxPoint(point);
                }
            }
            
            // Re-initialize four-bar after pivot points move
            this.geometry.initializeFourBar();
            
            this.draw();
        }
    }

    handleTouchEnd(e) {
        this.handleMouseUp();
    }
    
    startAnimation() {
        if (this.animationId) return;  // Already animating
        
        // Initialize four-bar linkage
        this.geometry.initializeFourBar();
        this.geometry.fourBarConfig = this.geometry.getFourBarConfig();
        
        this.geometry.isAnimating = true;  // Set animation flag
        
        const animate = (timestamp) => {
            // Stop animation if mouse is down or range is not reachable
            if (this.isDragging || !this.geometry.isValidRangeReachable()) {
                this.stopAnimation();
                return;
            }
            
            // Update animation time
            if (!this.lastTimestamp) {
                this.lastTimestamp = timestamp;
            }
            const deltaTime = timestamp - this.lastTimestamp;
            this.lastTimestamp = timestamp;
            
            this.animationTime = (this.animationTime + deltaTime) % this.animationDuration;
            
            // Calculate progress (0 to 1, then 1 to 0)
            let progress = this.animationTime / (this.animationDuration / 2);
            if (progress > 1) {
                progress = 2 - progress;  // Return back to closed position
            }
            
            // Apply easing to progress
            progress = (1 - Math.cos(progress * Math.PI)) / 2;
            
            // Get angle range and interpolate
            const range = this.geometry.getValidAngleRange();
            const angle = range.start - (range.start - range.end) * progress;
            
            // Update linkage position
            this.geometry.updateFourBarPosition(angle);
            
            // Draw
            this.draw();
            
            // Continue animation
            this.animationId = requestAnimationFrame(animate);
        };
        
        this.lastTimestamp = null;
        this.animationTime = 0;
        this.animationId = requestAnimationFrame(animate);
    }
    
    stopAnimation() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
            this.lastTimestamp = null;
            this.geometry.isAnimating = false;
            // Just redraw without modifying the configuration
            this.draw();
        }
    }
    
    getMousePoint(e) {
        // Get canvas bounding rect relative to viewport
        const rect = this.canvas.getBoundingClientRect();
        
        // Convert to model coordinates
        return this.inverseTransform({
            x: (e.clientX - rect.left) * (this.displayWidth / rect.width),
            y: (e.clientY - rect.top) * (this.displayHeight / rect.height)
        });
    }
    
    // Download a zip containing the template as PDF, DXF and SVG, plus the measurements as text
    async generateTemplate() {
        const bounds = this.geometry.getTemplateBounds();
        const selectedUnit = document.querySelector('input[name="units"]:checked').value;
        const templateGenerator = new TemplateGenerator(this.geometry, selectedUnit);
        
        // Conversion factors for PDF (which uses cm)
        const unitConversions = {
            mm: { toUnit: 0.1, label: 'mm', scaleLength: 100 },    // divide by 10 to convert mm to cm
            cm: { toUnit: 1, label: 'cm', scaleLength: 10 },       // no conversion needed
            in: { toUnit: 2.54, label: 'in', scaleLength: 3 }      // multiply by 2.54 to convert inches to cm
        };
        const unitConv = unitConversions[selectedUnit];
        
        // Create initial PDF (we'll set size per page)
        const { jsPDF } = window.jspdf;
        const margin = 0.5;  // 0.5cm margin
        
        // Initialize PDF with a temporary size - we'll add properly sized pages
        const pdf = new jsPDF('p', 'cm', [21, 29.7]);  // A4 portrait as initial size
        
        // Helper functions for drawing
        const drawBoxOutline = (transform) => {
            pdf.setDrawColor(40);  // Dark gray instead of pure black
            pdf.setLineWidth(0.015);  // Slightly thicker lines
            
            const boxVertices = this.geometry.getBoxVertices();
            for (let i = 0; i < boxVertices.length; i++) {
                const p1 = boxVertices[i];
                const p2 = boxVertices[(i + 1) % boxVertices.length];
                
                const tp1 = transform(p1);
                const tp2 = transform(p2);
                pdf.line(tp1.x, tp1.y, tp2.x, tp2.y);
            }
        };
        
        const drawClosedLidOutline = (transform) => {
            pdf.setDrawColor(120);  // Lighter gray for lid
            pdf.setLineWidth(0.015);  // Match box line weight
            pdf.setLineDashPattern([0.05, 0.05], 0);  // Dotted line for lid
            
            const lidVertices = this.geometry.getClosedLidVertices();
            for (let i = 0; i < lidVertices.length; i++) {
                const p1 = lidVertices[i];
                const p2 = lidVertices[(i + 1) % lidVertices.length];
                
                const tp1 = transform(p1);
                const tp2 = transform(p2);
                pdf.line(tp1.x, tp1.y, tp2.x, tp2.y);
            }
            pdf.setLineDashPattern([], 0);  // Reset dash
        };
        
        // Coordinates from the bottom-left corner of the closed lid, shown beside each pivot dot
        const origin = this.geometry.getTemplateOrigin();
        const pivotLabel = (point) => `(${templateGenerator.format(point.x - origin.x)}, ${templateGenerator.format(point.y - origin.y)})`;
        
        // Room on the right of each page for those labels, at the largest font size used
        pdf.setFontSize(8);
        const pivotLabelWidth = 0.16 + Math.max(...[
            this.geometry.redBoxPoint, this.geometry.blueBoxPoint,
            this.geometry.redClosedPoint, this.geometry.blueClosedPoint
        ].map(point => pdf.getTextWidth(pivotLabel(point))));
        
        const drawPivotPoints = (transform, fontSize = 8) => {
            const points = [
                { point: this.geometry.redBoxPoint, color: '#E63946' },  // Warmer red
                { point: this.geometry.blueBoxPoint, color: '#457B9D' }, // Muted blue
                { point: this.geometry.redClosedPoint, color: '#E63946' },
                { point: this.geometry.blueClosedPoint, color: '#457B9D' }
            ];
            
            const radius = 0.08;  // Slightly smaller points
            pdf.setLineWidth(0.01);
            for (const {point, color} of points) {
                const p = transform(point);
                pdf.setFillColor(color);
                pdf.circle(p.x, p.y, radius, 'F');
                // Add subtle border
                pdf.setDrawColor(40);
                pdf.circle(p.x, p.y, radius, 'S');
                
                // Label with coordinates from the bottom-left corner of the closed lid
                pdf.setFontSize(fontSize);
                pdf.setTextColor(color);
                pdf.text(pivotLabel(point), p.x + radius * 2, p.y - radius * 2);
            }
            pdf.setTextColor(40);
        };
        
        const drawConnectionLines = (transform, withLabels = true, fontSize = 8) => {
            const drawConnection = (boxPoint, lidPoint, color) => {
                const tp1 = transform(boxPoint);
                const tp2 = transform(lidPoint);
                
                pdf.setLineWidth(0.02);
                pdf.setDrawColor(color);
                pdf.line(tp1.x, tp1.y, tp2.x, tp2.y);
                
                // Calculate length in model units
                const length = Math.sqrt(
                    Math.pow(boxPoint.x - lidPoint.x, 2) + 
                    Math.pow(boxPoint.y - lidPoint.y, 2)
                );

                // Position text at midpoint of line
                const midX = (tp1.x + tp2.x) / 2;
                const midY = (tp1.y + tp2.y) / 2;
                
                // Draw length label using current unit system
                pdf.setFontSize(fontSize);
                pdf.setTextColor(40);
                pdf.text(`${templateGenerator.format(length)}${unitConv.label}`, midX, midY);
            };
            
            // Draw lines between red and blue pivot points
            drawConnection(this.geometry.redBoxPoint, this.geometry.redClosedPoint, '#E63946');
            drawConnection(this.geometry.blueBoxPoint, this.geometry.blueClosedPoint, '#457B9D');
            
            pdf.setTextColor(40);  // Reset text color
        };
        
        // Coordinates of each corner of the closed box and lid, with a dot at the origin of the
        // coordinates (the bottom-left corner of the closed lid). The close-up page shows only
        // the corners on it. Corners are measured from the origin, so add it back to draw them.
        const drawCorners = (transform, fontSize = 8, area = null) => {
            const gap = 0.1;
            pdf.setFontSize(fontSize);
            pdf.setTextColor(0);
            pdf.setFillColor(0);
            for (const corner of templateGenerator.getCorners()) {
                const x = corner.point.x + origin.x;
                const y = corner.point.y + origin.y;
                if (area && (x < area.minX || x > area.maxX || y < area.minY || y > area.maxY)) continue;
                const p = transform({ x, y });
                if (corner.isOrigin) pdf.circle(p.x, p.y, 0.05, 'F');
                pdf.text(corner.text, p.x + (corner.right ? gap : -gap), p.y + (corner.above ? -gap : gap), {
                    align: corner.right ? 'left' : 'right',
                    baseline: corner.above ? 'bottom' : 'top'
                });
            }
            pdf.setTextColor(40);
        };
        
        const drawScaleLine = (pageWidth, pageHeight, fontSize = 8) => {
            // Calculate scale length to fit within the page width
            const maxScaleLength = pageWidth - 2 * margin;
            let scaleLength = unitConv.scaleLength;
            let scaleLengthCm = scaleLength * unitConv.toUnit;
            
            while (scaleLengthCm > maxScaleLength && scaleLength > 1) {
                scaleLength = Math.floor(scaleLength / 2);
                scaleLengthCm = scaleLength * unitConv.toUnit;
            }
            
            const scaleStartX = margin;
            const scaleLineY = pageHeight - margin;
            const scaleEndX = scaleStartX + scaleLengthCm;
            
            // Draw scale line with modern style
            pdf.setDrawColor(40);
            pdf.setLineWidth(0.02);
            pdf.line(scaleStartX, scaleLineY, scaleEndX, scaleLineY);
            
            // End ticks with subtle extension
            const tickHeight = 0.15;
            pdf.setLineWidth(0.015);
            pdf.line(scaleStartX, scaleLineY - tickHeight/2, scaleStartX, scaleLineY + tickHeight/2);
            pdf.line(scaleEndX, scaleLineY - tickHeight/2, scaleEndX, scaleLineY + tickHeight/2);
            
            // Scale label with background
            pdf.setFontSize(fontSize);
            const text = `${scaleLength}${unitConv.label}`;
            const textWidth = pdf.getTextWidth(text);
            const padding = 0.1;
            
            const textX = (scaleStartX + scaleEndX) / 2 - textWidth/2;
            const textY = scaleLineY + 0.3;
            
            // White background for better readability
            pdf.setFillColor(255);
            pdf.rect(textX - padding, textY - fontSize/72*2.54, 
                    textWidth + padding*2, fontSize/72*2.54 + padding*2, 'F');
            
            pdf.setTextColor(40);
            pdf.text(text, textX, textY);
        };
        
        // Page 1: Template with pivot points - size based on template bounds
        const page1Width = bounds.maxX * unitConv.toUnit - bounds.minX * unitConv.toUnit + 2 * margin + pivotLabelWidth;
        // Room under the drawing for the scale line, so it doesn't run along the box's bottom edge
        const scaleRoom = 0.8;
        const page1Height = bounds.maxY * unitConv.toUnit - bounds.minY * unitConv.toUnit + 2 * margin + scaleRoom;
        const page1Orientation = page1Width > page1Height ? 'l' : 'p';
        
        // Calculate font size based on page dimensions
        const page1FontSize = Math.min(8, Math.max(6, Math.min(page1Width, page1Height) / 10));
        
        // Remove the default first page and add our custom sized one
        pdf.deletePage(1);
        pdf.addPage([Math.max(page1Width, page1Height), Math.min(page1Width, page1Height)], page1Orientation);
        
        // Transform for page 1 (template view)
        const transformTemplate = (point) => ({
            x: point.x * unitConv.toUnit - bounds.minX * unitConv.toUnit + margin,
            y: bounds.maxY * unitConv.toUnit - point.y * unitConv.toUnit + margin
        });
        
        drawBoxOutline(transformTemplate);
        drawClosedLidOutline(transformTemplate);
        drawPivotPoints(transformTemplate, page1FontSize);
        drawConnectionLines(transformTemplate, true, page1FontSize);
        drawCorners(transformTemplate, page1FontSize, bounds);
        drawScaleLine(page1Width, page1Height, page1FontSize);
        
        // Page 2: Measurements, on A4
        const textMargin = 1.5;
        const lineHeight = 0.45;
        pdf.addPage([21, 29.7], 'p');
        pdf.setFont('courier', 'normal');
        pdf.setFontSize(9);
        pdf.setTextColor(40);
        templateGenerator.getMeasurementLines().forEach((line, i) => {
            pdf.text(line, textMargin, textMargin + i * lineHeight);
        });
        pdf.setFont('helvetica', 'normal');
        
        // Full template page with complete box outline
        const getFullTemplateBounds = () => {
            const points = [
                ...this.geometry.getBoxVertices(),
                ...this.geometry.getClosedLidVertices(),
                this.geometry.redBoxPoint,
                this.geometry.blueBoxPoint
            ];
            
            const bounds = {
                minX: Infinity,
                maxX: -Infinity,
                minY: Infinity,
                maxY: -Infinity
            };
            
            points.forEach(p => {
                bounds.minX = Math.min(bounds.minX, p.x);
                bounds.maxX = Math.max(bounds.maxX, p.x);
                bounds.minY = Math.min(bounds.minY, p.y);
                bounds.maxY = Math.max(bounds.maxY, p.y);
            });
            
            return bounds;
        };
        
        const fullTemplateBounds = getFullTemplateBounds();
        const fullTemplateWidth = (fullTemplateBounds.maxX - fullTemplateBounds.minX) * unitConv.toUnit + 2 * margin + pivotLabelWidth;
        const fullTemplateHeight = (fullTemplateBounds.maxY - fullTemplateBounds.minY) * unitConv.toUnit + 2 * margin + scaleRoom;
        const fullTemplateOrientation = fullTemplateWidth > fullTemplateHeight ? 'l' : 'p';
        
        // Calculate font size based on page dimensions
        const fullTemplateFontSize = Math.min(8, Math.max(6, Math.min(fullTemplateWidth, fullTemplateHeight) / 10));
        
        pdf.addPage([Math.max(fullTemplateWidth, fullTemplateHeight), Math.min(fullTemplateWidth, fullTemplateHeight)], fullTemplateOrientation);
        
        // Transform for full template view
        const transformFullTemplate = (point) => ({
            x: (point.x - fullTemplateBounds.minX) * unitConv.toUnit + margin,
            y: (fullTemplateBounds.maxY - point.y) * unitConv.toUnit + margin
        });
        
        drawBoxOutline(transformFullTemplate);
        drawClosedLidOutline(transformFullTemplate);
        drawPivotPoints(transformFullTemplate, fullTemplateFontSize);
        drawConnectionLines(transformFullTemplate, true, fullTemplateFontSize);
        drawCorners(transformFullTemplate, fullTemplateFontSize);
        drawScaleLine(fullTemplateWidth, fullTemplateHeight, fullTemplateFontSize);
        
        const zip = new JSZip();
        zip.file('hinge-template.pdf', pdf.output('blob'));
        zip.file('hinge-template.dxf', templateGenerator.generateDxf());
        zip.file('hinge-template.svg', templateGenerator.generateSvg());
        zip.file('measurements.txt', templateGenerator.getMeasurementsText());
        
        const content = await zip.generateAsync({type: 'blob'});
        saveAs(content, `hinge-template-${selectedUnit}.zip`);
    }
}