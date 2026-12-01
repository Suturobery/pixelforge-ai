// PixelForge AI — shared sprite preview canvas helper (checkerboard + pixels).

let cachedTmpCanvas: HTMLCanvasElement | null = null

/** Draw a dark checkerboard (transparency indicator) + RGBA buffer at native size. */
export function drawSpritePreview(canvas: HTMLCanvasElement | null, rgba: Uint8ClampedArray | null, width: number, height = width): void {
  if (!canvas || width <= 0 || height <= 0) return
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      ctx.fillStyle = ((x >> 2) + (y >> 2)) % 2 === 0 ? '#27272a' : '#18181b'
      ctx.fillRect(x, y, 4, 4)
    }
  }
  if (!rgba) return
  if (!cachedTmpCanvas) {
    cachedTmpCanvas = document.createElement('canvas')
  }
  if (cachedTmpCanvas.width !== width || cachedTmpCanvas.height !== height) {
    cachedTmpCanvas.width = width
    cachedTmpCanvas.height = height
  }
  const tctx = cachedTmpCanvas.getContext('2d')
  if (!tctx) return
  tctx.clearRect(0, 0, width, height)
  tctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(cachedTmpCanvas, 0, 0)
}
