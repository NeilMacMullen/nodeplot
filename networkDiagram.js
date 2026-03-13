const canvas = document.getElementById('networkCanvas');
const ctx = canvas.getContext('2d');
const tooltip = document.getElementById('tooltip');
const csvFileInput = document.getElementById('csvFileInput');
const positionsFileInput = document.getElementById('positionsFileInput');
const invertQualityCheckbox = document.getElementById('invertQuality');
const autoScaleCheckbox = document.getElementById('autoScale');
const logScaleCheckbox = document.getElementById('logScale');
const swapXYCheckbox = document.getElementById('swapXY');
const toggleOptionsButton = document.getElementById('toggleOptionsButton');
const optionsPanel = document.getElementById('optionsPanel');

let nodes = [];
let edges = [];
let selectedNode = null;
let highlightedSourceNode = null; // Track clicked source node for highlighting
let highlightedTargetNode = null; // Track clicked target node for highlighting
let isDragging = false;
let offsetX = 0;
let offsetY = 0;
let animationId = null;
let isSimulating = true;
let minQuality = 0;
let maxQuality = 100;
let fixedPositions = new Map(); // Store fixed positions
let rawPositions = []; // Store raw positions from CSV

// Set canvas size
function resizeCanvas() {
    const container = document.querySelector('.container');
    const isOptionsHidden = container.classList.contains('options-hidden');

    const oldWidth = canvas.width || 1;
    const oldHeight = canvas.height || 1;

    canvas.width = canvas.parentElement.clientWidth;

    if (isOptionsHidden) {
        // When options are hidden, use most of the viewport height
        canvas.height = window.innerHeight - 150;
    } else {
        // Normal height when options are visible
        canvas.height = 600;
    }

    // Scale node positions to fit new canvas size
    if (nodes.length > 0 && oldWidth > 1 && oldHeight > 1) {
        const scaleX = canvas.width / oldWidth;
        const scaleY = canvas.height / oldHeight;

        nodes.forEach(node => {
            node.x *= scaleX;
            node.y *= scaleY;
        });
    }

    draw();
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Parse CSV file
function parseCSV(text) {
    const lines = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim());

    const sourceIndex = headers.findIndex(h => h.toLowerCase() === 'source');
    const targetIndex = headers.findIndex(h => h.toLowerCase() === 'target');
    const qualityIndex = headers.findIndex(h => h.toLowerCase() === 'quality');

    if (sourceIndex === -1 || targetIndex === -1) {
        alert('CSV must have "Source" and "Target" columns');
        return;
    }

    edges = [];
    const nodeSet = new Set();
    const sourceNodes = new Set();
    const targetNodes = new Set();

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        const values = line.split(',').map(v => v.trim());
        const source = values[sourceIndex];
        const target = values[targetIndex];
        const quality = qualityIndex !== -1 ? parseFloat(values[qualityIndex]) : 100;

        if (source && target) {
            nodeSet.add(source);
            nodeSet.add(target);
            sourceNodes.add(source);
            targetNodes.add(target);
            edges.push({ source, target, quality });
        }
    }

    // Calculate min and max quality for auto-scaling
    if (edges.length > 0) {
        minQuality = Math.min(...edges.map(e => e.quality));
        maxQuality = Math.max(...edges.map(e => e.quality));
    } else {
        minQuality = 0;
        maxQuality = 100;
    }

    // Create nodes with positions
    nodes = Array.from(nodeSet).map((id, index) => {
        // Check if this node has a fixed position
        const fixedPos = fixedPositions.get(id);

        let x, y;
        const isFixed = !!fixedPos;

        if (isFixed) {
            x = fixedPos.x;
            y = fixedPos.y;
        } else {
            // Random initial positions near center
            const centerX = canvas.width / 2;
            const centerY = canvas.height / 2;
            const randomOffset = 50;
            x = centerX + (Math.random() - 0.5) * randomOffset;
            y = centerY + (Math.random() - 0.5) * randomOffset;
        }

        // Determine node type
        const isSource = sourceNodes.has(id) && !targetNodes.has(id);
        const isTarget = targetNodes.has(id) && !sourceNodes.has(id);

        // Calculate required radius based on text length and node type
        ctx.font = 'bold 12px Arial';
        const textWidth = ctx.measureText(id).width;
        let minRadius = Math.max(20, (textWidth / 2) + 8);

        // Make target nodes smaller
        if (isTarget) {
            minRadius = Math.max(15, (textWidth / 2) + 5);
        }

        return {
            id,
            x: x,
            y: y,
            vx: 0, // velocity x
            vy: 0, // velocity y
            radius: minRadius,
            isSource: isSource,
            isTarget: isTarget,
            isFixed: isFixed
        };
    });

    isSimulating = true;
    simulate();
}

// Parse positions CSV file
function parsePositionsCSV(text) {
    const lines = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim());

    const nodeIndex = headers.findIndex(h => h.toLowerCase() === 'node');
    const xIndex = headers.findIndex(h => h.toLowerCase() === 'x');
    const yIndex = headers.findIndex(h => h.toLowerCase() === 'y');

    if (nodeIndex === -1 || xIndex === -1 || yIndex === -1) {
        alert('Positions CSV must have "Node", "X", and "Y" columns');
        return;
    }

    rawPositions = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        const values = line.split(',').map(v => v.trim());
        const node = values[nodeIndex];
        const x = parseFloat(values[xIndex]);
        const y = parseFloat(values[yIndex]);

        if (node && !isNaN(x) && !isNaN(y)) {
            rawPositions.push({ node, x, y });
        }
    }

    if (rawPositions.length === 0) {
        alert('No valid positions found in CSV');
        return;
    }

    applyPositions();
}

// Apply positions with current settings (swap X/Y if needed)
function applyPositions() {
    if (rawPositions.length === 0) return;

    const swapXY = swapXYCheckbox.checked;

    // Get positions with X/Y potentially swapped
    const positions = rawPositions.map(p => ({
        node: p.node,
        x: swapXY ? p.y : p.x,
        y: swapXY ? p.x : p.y
    }));

    // Find the bounds of the position data
    const minX = Math.min(...positions.map(p => p.x));
    const maxX = Math.max(...positions.map(p => p.x));
    const minY = Math.min(...positions.map(p => p.y));
    const maxY = Math.max(...positions.map(p => p.y));

    const dataWidth = maxX - minX;
    const dataHeight = maxY - minY;

    // Calculate scaling to fit canvas with padding
    const padding = 50;
    const availableWidth = canvas.width - 2 * padding;
    const availableHeight = canvas.height - 2 * padding;

    const scaleX = dataWidth > 0 ? availableWidth / dataWidth : 1;
    const scaleY = dataHeight > 0 ? availableHeight / dataHeight : 1;
    const scale = Math.min(scaleX, scaleY); // Use uniform scale to preserve aspect ratio

    // Scale and center the positions
    const scaledWidth = dataWidth * scale;
    const scaledHeight = dataHeight * scale;
    const offsetX = (canvas.width - scaledWidth) / 2;
    const offsetY = (canvas.height - scaledHeight) / 2;

    // Store scaled positions
    fixedPositions.clear();
    positions.forEach(pos => {
        const scaledX = (pos.x - minX) * scale + offsetX;
        const scaledY = (pos.y - minY) * scale + offsetY;
        fixedPositions.set(pos.node, { x: scaledX, y: scaledY });
    });

    // If nodes already exist, update their positions
    if (nodes.length > 0) {
        nodes.forEach(node => {
            const fixedPos = fixedPositions.get(node.id);
            if (fixedPos) {
                node.x = fixedPos.x;
                node.y = fixedPos.y;
                node.vx = 0;
                node.vy = 0;
                node.isFixed = true;
            }
        });
    }

    // Add orphan nodes (in positions but not in network)
    const existingNodeIds = new Set(nodes.map(n => n.id));
    fixedPositions.forEach((pos, nodeId) => {
        if (!existingNodeIds.has(nodeId)) {
            nodes.push({
                id: nodeId,
                x: pos.x,
                y: pos.y,
                vx: 0,
                vy: 0,
                radius: 10,
                isSource: false,
                isTarget: false,
                isFixed: true,
                isOrphan: true
            });
        }
    });

    draw();
}

// Get color based on quality
function getQualityColor(quality) {
    if (quality >= 90) return '#2ecc71'; // Excellent - green
    if (quality >= 70) return '#3498db'; // Good - blue
    if (quality >= 50) return '#f39c12'; // Fair - orange
    return '#e74c3c'; // Poor - red
}

// Normalize quality value based on settings
function normalizeQuality(quality) {
    const useAutoScale = autoScaleCheckbox.checked;
    const invertQuality = invertQualityCheckbox.checked;
    const useLogScale = logScaleCheckbox.checked;

    // Step 1: Normalize to 0-1 range
    let normalized;
    if (useAutoScale && maxQuality > minQuality) {
        // Use actual data range
        normalized = (quality - minQuality) / (maxQuality - minQuality);
    } else {
        // Use 0-100 range
        normalized = quality / 100;
    }

    // Step 2: Apply logarithmic scale if enabled
    if (useLogScale) {
        // Apply log scale: log(1 + 9*x) / log(10)
        // This maps 0->0 and 1->1 smoothly
        normalized = Math.log(1 + 9 * normalized) / Math.log(10);
    }

    // Step 3: Invert if needed
    if (invertQuality) {
        normalized = 1 - normalized;
    }

    return normalized;
}

// Draw the network diagram
function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Find highlighted targets if a source is selected (green highlighting)
    const highlightedTargetIds = new Set();
    if (highlightedSourceNode) {
        edges.forEach(edge => {
            if (edge.source === highlightedSourceNode.id) {
                highlightedTargetIds.add(edge.target);
            }
        });
    }

    // Find highlighted sources if a target is selected (blue highlighting)
    const highlightedSourceIds = new Set();
    if (highlightedTargetNode) {
        edges.forEach(edge => {
            if (edge.target === highlightedTargetNode.id) {
                highlightedSourceIds.add(edge.source);
            }
        });
    }

    // Draw edges
    edges.forEach(edge => {
        const sourceNode = nodes.find(n => n.id === edge.source);
        const targetNode = nodes.find(n => n.id === edge.target);

        if (sourceNode && targetNode) {
            ctx.beginPath();
            ctx.moveTo(sourceNode.x, sourceNode.y);
            ctx.lineTo(targetNode.x, targetNode.y);

            // Highlight edges from selected source (green)
            if (highlightedSourceNode && edge.source === highlightedSourceNode.id) {
                ctx.strokeStyle = '#2ecc71'; // Green for source->target highlighting
                ctx.lineWidth = 4;
            // Highlight edges to selected target (blue)
            } else if (highlightedTargetNode && edge.target === highlightedTargetNode.id) {
                ctx.strokeStyle = '#3498db'; // Blue for target->source highlighting
                ctx.lineWidth = 4;
            } else {
                ctx.strokeStyle = getQualityColor(edge.quality);
                ctx.lineWidth = 2;
            }
            ctx.stroke();

            // Draw quality label at midpoint
            const midX = (sourceNode.x + targetNode.x) / 2;
            const midY = (sourceNode.y + targetNode.y) / 2;
            ctx.fillStyle = '#333';
            ctx.font = '10px Arial';
            ctx.fillText(edge.quality.toFixed(1), midX, midY);
        }
    });

    // Helper function to draw a single node
    function drawNode(node) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, 2 * Math.PI);

        // Check if this node is highlighted
        const isHighlightedSource = highlightedSourceNode === node;
        const isHighlightedTarget = highlightedTargetNode === node;
        const isHighlightedAsTarget = highlightedTargetIds.has(node.id);
        const isHighlightedAsSource = highlightedSourceIds.has(node.id);

        // Color based on node type
        if (node.isOrphan) {
            ctx.fillStyle = '#e74c3c'; // Red for orphan nodes
        } else if (node.isSource) {
            ctx.fillStyle = '#3498db'; // Blue for source nodes
        } else if (node.isTarget) {
            ctx.fillStyle = '#e67e22'; // Orange for target nodes
        } else {
            ctx.fillStyle = '#9b59b6'; // Purple for nodes that are both
        }

        ctx.fill();

        // Stroke style based on highlight and fixed status
        if (isHighlightedSource || isHighlightedAsTarget) {
            ctx.strokeStyle = '#2ecc71'; // Green border for source highlighting
            ctx.lineWidth = 4;
        } else if (isHighlightedTarget || isHighlightedAsSource) {
            ctx.strokeStyle = '#3498db'; // Blue border for target highlighting
            ctx.lineWidth = 4;
        } else if (node.isFixed) {
            ctx.strokeStyle = '#c0392b'; // Red border for fixed nodes
            ctx.lineWidth = 3;
        } else {
            ctx.strokeStyle = '#2c3e50';
            ctx.lineWidth = 2;
        }
        ctx.stroke();

        // Draw node label
        ctx.fillStyle = '#fff';
        const fontSize = node.isOrphan ? 8 : (node.isTarget ? 10 : 12);
        ctx.font = `bold ${fontSize}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(node.id, node.x, node.y);
    }

    // Draw nodes in z-order: source/both first, then target, then orphan on top
    nodes.filter(n => !n.isTarget && !n.isOrphan).forEach(drawNode);
    nodes.filter(n => n.isTarget && !n.isOrphan).forEach(drawNode);
    nodes.filter(n => n.isOrphan).forEach(drawNode);
}

// Physics simulation
function simulate() {
    if (!isSimulating) return;

    const damping = 0.85; // Velocity damping
    const repulsionStrength = 3000; // Repulsion between nodes
    const springLength = 150; // Ideal spring length

    nodes.forEach(node => {
        // Skip fixed nodes and dragged nodes
        if (node.isFixed || (node === selectedNode && isDragging)) {
            node.vx = 0;
            node.vy = 0;
            return;
        }

        let fx = 0;
        let fy = 0;

        // Repulsion from all other nodes
        nodes.forEach(otherNode => {
            if (node === otherNode) return;

            const dx = node.x - otherNode.x;
            const dy = node.y - otherNode.y;
            const distSq = dx * dx + dy * dy;
            const dist = Math.sqrt(distSq);

            if (dist > 0) {
                const force = repulsionStrength / distSq;
                fx += (dx / dist) * force;
                fy += (dy / dist) * force;
            }
        });

        // Spring forces from connected nodes
        edges.forEach(edge => {
            let otherNode = null;
            if (edge.source === node.id) {
                otherNode = nodes.find(n => n.id === edge.target);
            } else if (edge.target === node.id) {
                otherNode = nodes.find(n => n.id === edge.source);
            }

            if (otherNode) {
                const dx = otherNode.x - node.x;
                const dy = otherNode.y - node.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist > 0) {
                    // Use the normalize function to get spring strength
                    const normalizedQuality = normalizeQuality(edge.quality);
                    const springStrength = 0.01 + normalizedQuality * 0.04;
                    const displacement = dist - springLength;
                    const force = springStrength * displacement;

                    fx += (dx / dist) * force;
                    fy += (dy / dist) * force;
                }
            }
        });

        // Center attraction (weak)
        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;
        fx += (centerX - node.x) * 0.001;
        fy += (centerY - node.y) * 0.001;

        // Update velocity and position
        node.vx = (node.vx + fx) * damping;
        node.vy = (node.vy + fy) * damping;

        node.x += node.vx;
        node.y += node.vy;

        // Keep nodes within canvas bounds
        const margin = node.radius;
        if (node.x < margin) {
            node.x = margin;
            node.vx = 0;
        }
        if (node.x > canvas.width - margin) {
            node.x = canvas.width - margin;
            node.vx = 0;
        }
        if (node.y < margin) {
            node.y = margin;
            node.vy = 0;
        }
        if (node.y > canvas.height - margin) {
            node.y = canvas.height - margin;
            node.vy = 0;
        }
    });

    draw();
    animationId = requestAnimationFrame(simulate);
}

// Mouse event handlers
let mouseDownPos = { x: 0, y: 0 };
let hasDragged = false;

canvas.addEventListener('mousedown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    mouseDownPos = { x: mouseX, y: mouseY };
    hasDragged = false;

    selectedNode = nodes.find(node => {
        const dx = mouseX - node.x;
        const dy = mouseY - node.y;
        return Math.sqrt(dx * dx + dy * dy) < node.radius;
    });

    if (selectedNode) {
        isDragging = true;
        offsetX = mouseX - selectedNode.x;
        offsetY = mouseY - selectedNode.y;
    }
});

canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    if (isDragging && selectedNode) {
        const dx = mouseX - mouseDownPos.x;
        const dy = mouseY - mouseDownPos.y;
        if (Math.sqrt(dx * dx + dy * dy) > 5) {
            hasDragged = true;
        }
        selectedNode.x = mouseX - offsetX;
        selectedNode.y = mouseY - offsetY;
    }

    // Show tooltip
    const hoveredNode = nodes.find(node => {
        const dx = mouseX - node.x;
        const dy = mouseY - node.y;
        return Math.sqrt(dx * dx + dy * dy) < node.radius;
    });

    if (hoveredNode) {
        const connections = edges.filter(e => 
            e.source === hoveredNode.id || e.target === hoveredNode.id
        );

        tooltip.style.display = 'block';
        tooltip.style.left = e.clientX + 10 + 'px';
        tooltip.style.top = e.clientY + 10 + 'px';
        tooltip.innerHTML = `<strong>${hoveredNode.id}</strong><br>Connections: ${connections.length}`;
    } else {
        tooltip.style.display = 'none';
    }
});

canvas.addEventListener('mouseup', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // Check if this was a click (not a drag)
    if (!hasDragged && selectedNode) {
        // Check if clicked on a source node
        if (selectedNode.isSource) {
            // Clear target highlighting
            highlightedTargetNode = null;
            // Toggle highlight: if already highlighted, un-highlight; otherwise highlight
            if (highlightedSourceNode === selectedNode) {
                highlightedSourceNode = null;
            } else {
                highlightedSourceNode = selectedNode;
            }
            draw();
        } else if (selectedNode.isTarget) {
            // Clear source highlighting
            highlightedSourceNode = null;
            // Toggle highlight: if already highlighted, un-highlight; otherwise highlight
            if (highlightedTargetNode === selectedNode) {
                highlightedTargetNode = null;
            } else {
                highlightedTargetNode = selectedNode;
            }
            draw();
        } else {
            // Clicked on other node, clear highlighting
            if (highlightedSourceNode || highlightedTargetNode) {
                highlightedSourceNode = null;
                highlightedTargetNode = null;
                draw();
            }
        }
    }

    isDragging = false;
    selectedNode = null;
});

canvas.addEventListener('mouseleave', () => {
    isDragging = false;
    selectedNode = null;
    tooltip.style.display = 'none';
});

// Load network CSV when file is selected
csvFileInput.addEventListener('change', () => {
    const file = csvFileInput.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        parseCSV(e.target.result);
    };
    reader.readAsText(file);
});

// Load positions CSV when file is selected
positionsFileInput.addEventListener('change', () => {
    const file = positionsFileInput.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        parsePositionsCSV(e.target.result);
    };
    reader.readAsText(file);
});

// Toggle options panel
toggleOptionsButton.addEventListener('click', () => {
    const container = document.querySelector('.container');
    optionsPanel.classList.toggle('collapsed');
    container.classList.toggle('options-hidden');

    if (optionsPanel.classList.contains('collapsed')) {
        toggleOptionsButton.textContent = 'Show Options ▼';
    } else {
        toggleOptionsButton.textContent = 'Hide Options ▲';
    }
    // Resize canvas after panel animation completes
    setTimeout(resizeCanvas, 450);
});

// Swap X/Y checkbox handler
swapXYCheckbox.addEventListener('change', () => {
    applyPositions();
});
