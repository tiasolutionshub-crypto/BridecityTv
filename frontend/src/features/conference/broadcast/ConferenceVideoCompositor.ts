export type ConferenceTvLayout =
  | 'single'
  | 'grid-2'
  | 'grid-3'
  | 'grid-4'
  | 'grid-6'
  | 'speaker'
  | 'picture-in-picture'

export type ConferenceTvSelection = {
  layout: ConferenceTvLayout
  participantIds: string[]
}

export type ConferenceTvSceneTransform = {
  zoom: number
  cropX: number
  cropY: number
  aspectRatio: '16:9' | '4:3' | '1:1'
}

export class ConferenceVideoCompositor {
  private canvas: HTMLCanvasElement
  private context: CanvasRenderingContext2D

  private videos = new Map<string, HTMLVideoElement>()

  private selection: ConferenceTvSelection = {
    layout: 'single',
    participantIds: []
  }

  private frameId: number | null = null
  private sceneTransform: ConferenceTvSceneTransform = {
    zoom: 1,
    cropX: 0,
    cropY: 0,
    aspectRatio: '16:9'
  }

  constructor() {
    this.canvas = document.createElement('canvas')
    this.canvas.width = 1280
    this.canvas.height = 720

    const context = this.canvas.getContext('2d')

    if (!context) {
      throw new Error('Canvas rendering unavailable')
    }

    this.context = context
  }

  addParticipant(
    participantId: string,
    video: HTMLVideoElement
  ): void {
    this.videos.set(participantId, video)
  }

  removeParticipant(participantId: string): void {
    this.videos.delete(participantId)
  }

  setSelectedParticipant(
    participantId: string | null
  ): void {
    this.setSelection({
      layout: 'single',
      participantIds: participantId
        ? [participantId]
        : []
    })
  }

  getSelectedParticipant(): string | null {
    return this.selection.participantIds[0] ?? null
  }

  setSelection(selection: ConferenceTvSelection): void {
    const limits: Record<ConferenceTvLayout, number> = {
      single: 1,
      'grid-2': 2,
      'grid-3': 3,
      'grid-4': 4,
      'grid-6': 6,
      speaker: 4,
      'picture-in-picture': 2
    }

    if (!Object.prototype.hasOwnProperty.call(
      limits,
      selection.layout
    )) {
      throw new Error('Invalid television layout')
    }

    if (!Array.isArray(selection.participantIds)) {
      throw new Error('Invalid participant selection')
    }

    const ids = selection.participantIds

    if (
      ids.length > limits[selection.layout] ||
      ids.some(id =>
        typeof id !== 'string' ||
        id.trim().length === 0
      ) ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error('Invalid television participant set')
    }

    this.selection = {
      layout: selection.layout,
      participantIds: [...ids]
    }
  }

  getSelection(): ConferenceTvSelection {
    return {
      layout: this.selection.layout,
      participantIds: [...this.selection.participantIds]
    }
  }

  setSceneTransform(
    transform: ConferenceTvSceneTransform
  ): void {
    if (
      !Number.isFinite(transform.zoom) ||
      transform.zoom < 1 ||
      transform.zoom > 3 ||
      !Number.isFinite(transform.cropX) ||
      !Number.isFinite(transform.cropY) ||
      transform.cropX < -1 ||
      transform.cropX > 1 ||
      transform.cropY < -1 ||
      transform.cropY > 1
    ) {
      throw new Error('Invalid scene transform')
    }
    if (!['16:9', '4:3', '1:1'].includes(transform.aspectRatio)) {
      throw new Error('Invalid scene aspect ratio')
    }
    this.sceneTransform = { ...transform }
  }

  private participantForSource(
    sourceId: string,
    participantId: string
  ): boolean {
    return (
      sourceId === participantId ||
      sourceId.startsWith(participantId + ':')
    )
  }

  private isCameraSource(sourceId: string): boolean {
    const trackPart = sourceId.toLowerCase()

    return (
      trackPart.includes('camera') ||
      trackPart.includes('webcam')
    ) && !(
      trackPart.includes('screen') ||
      trackPart.includes('share')
    )
  }

  private chooseVideo(
    participantId: string
  ): HTMLVideoElement | null {
    const candidates = [...this.videos.entries()]
      .filter(([sourceId]) =>
        this.participantForSource(
          sourceId,
          participantId
        )
      )
      .filter(([, video]) =>
        video.readyState >=
          HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      )

    candidates.sort(([a], [b]) =>
      Number(this.isCameraSource(b)) -
      Number(this.isCameraSource(a))
    )

    return candidates[0]?.[1] ?? null
  }

  getDiagnosticState() {
    const selectedIds =
      this.selection.participantIds

    return {
      selectedParticipantId:
        selectedIds[0] ?? null,
      selectedParticipantIds: [...selectedIds],
      layout: this.selection.layout,
      drawingActive: this.frameId !== null,
      sources: [...this.videos.entries()].map(
        ([id, video]) => ({
          id,
          matchesSelection: selectedIds.some(
            participantId =>
              this.participantForSource(
                id,
                participantId
              )
          ),
          readyState: video.readyState,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          paused: video.paused,
          streamAttached:
            video.srcObject instanceof MediaStream
        })
      )
    }
  }

  private drawVideo(
    video: HTMLVideoElement,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    const transform = this.sceneTransform
    const ratios = {
      '16:9': 16 / 9,
      '4:3': 4 / 3,
      '1:1': 1
    } as const
    const targetRatio = ratios[transform.aspectRatio]
    let targetWidth = width
    let targetHeight = targetWidth / targetRatio
    if (targetHeight > height) {
      targetHeight = height
      targetWidth = targetHeight * targetRatio
    }

    const scale = Math.max(
      targetWidth / video.videoWidth,
      targetHeight / video.videoHeight
    ) * transform.zoom
    const drawWidth = video.videoWidth * scale
    const drawHeight = video.videoHeight * scale
    const offsetX = (
      targetWidth - drawWidth
    ) / 2 + transform.cropX * targetWidth * 0.25
    const offsetY = (
      targetHeight - drawHeight
    ) / 2 + transform.cropY * targetHeight * 0.25

    this.context.save()
    this.context.beginPath()
    this.context.rect(x, y, targetWidth, targetHeight)
    this.context.clip()
    this.context.drawImage(
      video,
      x + offsetX,
      y + offsetY,
      drawWidth,
      drawHeight
    )
    this.context.restore()
  }

  private draw = (): void => {
    const ctx = this.context
    const width = this.canvas.width
    const height = this.canvas.height

    ctx.fillStyle = '#101827'
    ctx.fillRect(0, 0, width, height)

    const selection = this.selection
    const ids = selection.participantIds

    const cells: Array<{
      x: number
      y: number
      width: number
      height: number
    }> = []

    if (selection.layout === 'single') {
      cells.push({
        x: 0,
        y: 0,
        width,
        height
      })
    } else if (selection.layout === 'grid-2') {
      for (let i = 0; i < 2; i++) {
        cells.push({
          x: i * width / 2,
          y: 0,
          width: width / 2,
          height
        })
      }
    } else if (selection.layout === 'grid-3') {
      cells.push({
        x: 0,
        y: 0,
        width,
        height: height / 2
      })

      cells.push({
        x: 0,
        y: height / 2,
        width: width / 2,
        height: height / 2
      })
    } else if (
      selection.layout === 'grid-4' ||
      selection.layout === 'speaker'
    ) {
      if (selection.layout === 'speaker' && ids.length > 1) {
        cells.push({
          x: 0,
          y: 0,
          width: width * 0.7,
          height
        })
        for (let i = 1; i < ids.length; i++) {
          cells.push({
            x: width * 0.7,
            y: (i - 1) * height / Math.max(1, ids.length - 1),
            width: width * 0.3,
            height: height / Math.max(1, ids.length - 1)
          })
        }
      } else {
        for (let i = 0; i < 4; i++) {
          cells.push({
            x: (i % 2) * width / 2,
            y: Math.floor(i / 2) * height / 2,
            width: width / 2,
            height: height / 2
          })
        }
      }
    } else if (selection.layout === 'grid-6') {
      for (let i = 0; i < 6; i++) {
        cells.push({
          x: (i % 3) * width / 3,
          y: Math.floor(i / 3) * height / 2,
          width: width / 3,
          height: height / 2
        })
      }
    } else if (selection.layout === 'picture-in-picture') {
      cells.push({
        x: 0,
        y: 0,
        width,
        height
      })
      if (ids.length > 1) {
        const pipWidth = width * 0.28
        const pipHeight = pipWidth * 9 / 16
        cells.push({
          x: width - pipWidth - 24,
          y: height - pipHeight - 24,
          width: pipWidth,
          height: pipHeight
        })
      }

      cells.push({
        x: width / 2,
        y: height / 2,
        width: width / 2,
        height: height / 2
      })
    }

    ids.forEach((participantId, index) => {
      const video = this.chooseVideo(participantId)
      const cell = cells[index]

      if (!video || !cell) return

      this.drawVideo(
        video,
        cell.x,
        cell.y,
        cell.width,
        cell.height
      )
    })

    this.frameId = requestAnimationFrame(this.draw)
  }

  start(): MediaStream {
    if (this.frameId === null) {
      this.draw()
    }

    return this.canvas.captureStream(30)
  }

  stop(): void {
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }

    this.videos.clear()

    this.selection = {
      layout: 'single',
      participantIds: []
    }
  }
}
