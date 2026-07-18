export default class Canvas {
  constructor(canvas, alpha = false) {
    this.canvas = canvas
    this.ctx    = canvas.getContext('2d', {alpha})

    // Reassigning width/height reallocates + clears the bitmap and forces a
    // reflow — costly at 60fps.  Only resize when the display size actually
    // changed; otherwise reset the context (clears + restores transform/styles
    // to defaults, matching the width-reset behaviour) without reallocating.
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    if (canvas.width != cw || canvas.height != ch) {
      canvas.width  = cw
      canvas.height = ch
    } else if (this.ctx.reset) this.ctx.reset()
    else {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0)
      this.ctx.clearRect(0, 0, cw, ch)
    }

    this.w = canvas.width
    this.h = canvas.height
  }


  clear(color = '#000') {
    this.ctx.save()
    this.ctx.fillStyle = color
    this.ctx.fillRect(0, 0, this.w, this.h)
    this.ctx.restore()
  }


  drawGrid(rows, cols, color = '#444') {
    const ctx = this.ctx
    ctx.save()
    ctx.strokeStyle = color

    // Rows
    for (let i = 0; i < rows; i++) {
      let y = (i + 1) * this.h / (rows + 1)
      ctx.beginPath()
      ctx.lineWidth = i == Math.floor(rows / 2) ? 1 : 0.5
      ctx.moveTo(0, y)
      ctx.lineTo(this.w, y)
      ctx.stroke()
    }

    // Columns
    for (let i = 0; i < cols; i++) {
      let x = (i + 1) * this.w / (cols + 1)
      ctx.beginPath()
      ctx.lineWidth = i == Math.floor(cols / 2) ? 1 : 0.5
      ctx.moveTo(x, 0)
      ctx.lineTo(x, this.h)
      ctx.stroke()
    }

    ctx.restore()
  }
}