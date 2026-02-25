export default class Canvas {
  constructor(canvas) {
    this.canvas = canvas
    this.ctx    = canvas.getContext('2d')
    this.w      = canvas.width  = canvas.clientWidth
    this.h      = canvas.height = canvas.clientHeight
  }


  clear() {
    this.ctx.clearRect(0, 0, this.w, this.h)
  }


  drawGrid(rows, cols, color = '#444') {
    const ctx = this.ctx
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
  }
}