/** Resolve the painted chat canvas, not the document's generic theme token.
 * Transparent wrappers are common in both chat pages and docked sidechat. */
export function visualizationBackground(element) {
    if (!element)
        return undefined;
    const context = element.ownerDocument.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!context)
        return undefined;
    let red = 0, green = 0, blue = 0, alpha = 0;
    for (let current = element; current; current = current.parentElement) {
        const color = getComputedStyle(current).backgroundColor;
        // Canvas normalizes CSS Color 4 and legacy colors alike. Composite from
        // the nearest translucent layer outward until reaching an opaque canvas.
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        const contribution = (pixel[3] / 255) * (1 - alpha);
        red += pixel[0] * contribution;
        green += pixel[1] * contribution;
        blue += pixel[2] * contribution;
        alpha += contribution;
        if (alpha >= 1)
            return `rgb(${Math.round(red)}, ${Math.round(green)}, ${Math.round(blue)})`;
    }
    // Without a known painted canvas, retain the kit's light/dark fallback.
    return undefined;
}
