import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Input } from '../engine/input'
import { Physics, RAPIER } from '../engine/physics'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { FollowCamera } from './camera'
import { Collectibles } from './collectibles'
import { CONFIG } from './config'
import { tuning } from './tuning'
import { Effects } from './fx'
import { Player, type PlayerEvent } from './player'
import { createRun, tick, type RunState } from './rules'
import { World, type ActivityPortal, type ActivityPortalId, type ActivityTarget, type TaskId, type TaskSpot } from './world'

export type Mode = 'attract' | 'playing' | 'paused' | 'ended'
export type Hint = 'move' | 'look' | 'interact' | 'jump' | 'dash' | 'cores'
export type Compass = { angle: number; distance: number; rise: number }
export type DialoguePayload = { speaker: string; text: string; choices: string[]; taskId: TaskId }

/** فعالیت‌های خانهٔ امید؛ هر فعالیت یک فضای سه‌بعدی مستقل و قابل توسعه دارد. */
export type HopeActivityId = 'city' | 'knowledge' | 'puzzles' | 'lights' | 'workshop' | 'journal'
export type HopeActivity = {
  id: HopeActivityId
  title: string
  subtitle: string
  unlocked: boolean
  completed: boolean
  score: number
}

const HOPE_ACTIVITIES: readonly HopeActivity[] = [
  { id: 'city', title: 'شهر امید', subtitle: 'مأموریت‌های اخلاقی؛ از همدلی تا ایستادگی در برابر بی‌عدالتی', unlocked: true, completed: false, score: 0 },
  { id: 'knowledge', title: 'تالار دانایی', subtitle: 'پرسش‌های کوتاه و بازخورد فوری', unlocked: true, completed: false, score: 0 },
  { id: 'puzzles', title: 'باغ پازل‌ها', subtitle: 'کلمه، جمله و رمزگشایی', unlocked: true, completed: false, score: 0 },
  { id: 'lights', title: 'مسیر چراغ‌ها', subtitle: 'حرکت، پرش و جمع‌آوری نور', unlocked: true, completed: false, score: 0 },
  { id: 'workshop', title: 'کارگاه آثار', subtitle: 'ساخت پیام و کارت امید', unlocked: true, completed: false, score: 0 },
  { id: 'journal', title: 'دفتر پیشرفت', subtitle: 'نشان‌ها و مسیرهای بازشده', unlocked: true, completed: false, score: 0 },
]

const ACTIVITY_PROGRESS_KEY = 'cheraghomid.activity-progress'

export type GameHooks = {
  popup(text: string, screen: { x: number; y: number }, kind: 'score' | 'hurt'): void
  hurt(): void
  hint(hint: Hint | null): void
  dialogue(dialogue: DialoguePayload | null): void
  objective(text: string): void
  hope(value: number): void
  /** The first-run tutorial reached its last step. */
  tutorialDone(): void
  end(run: RunState): void
  activity(id: ActivityPortalId): void
}

const DIALOGUES: Record<TaskId, DialoguePayload> = {
  neighbor: {
    taskId: 'neighbor', speaker: 'سارا، همسایهٔ محله',
    text: 'سبدهای نان برای چند خانواده گم شده است. می‌توانی کمک کنی تا همه سهم خودشان را پیدا کنند؟',
    choices: ['با آرامش جست‌وجو می‌کنم و سهم همه را در نظر می‌گیرم.', 'وقت ندارم؛ هرکس زودتر رسید، بردارد.'],
  },
  dialogue: {
    taskId: 'dialogue', speaker: 'یونس، نگهبان میدان',
    text: 'دو شهروند دربارهٔ استفاده از نیمکت‌های میدان اختلاف دارند. هر دو می‌خواهند شنیده شوند.',
    choices: ['اول به حرف هر دو نفر گوش می‌دهم و راهی عادلانه پیدا می‌کنم.', 'یکی را انتخاب می‌کنم تا بحث زودتر تمام شود.'],
  },
  message: {
    taskId: 'message', speaker: 'نورا، کتابدار خانهٔ فرهنگ',
    text: 'پیامی دربارهٔ یک کار داوطلبانه آماده شده است. مهم است که امید را با صداقت و مسئولیت منتقل کنیم.',
    choices: ['پیام را دقیق و با احترام به اهالی می‌رسانم.', 'پیام را آن‌طور تغییر می‌دهم که محبوب‌تر به نظر برسد.'],
  },
  garden: {
    taskId: 'garden', speaker: 'حامد، باغبان محله',
    text: 'آب باغ کم است و باید بین درخت‌ها و گل‌ها عادلانه تقسیم شود.',
    choices: ['آب را عادلانه تقسیم می‌کنم تا همهٔ باغ زنده بماند.', 'فقط پرگل‌ترین قسمت را آب می‌دهم.'],
  },
  justice: {
    taskId: 'justice', speaker: 'رها، داوطلب دادخواهی محله',
    text: 'در تقسیم آب آشامیدنی، مسئول توزیع سهم یک خانوادهٔ تازه‌وارد را بدون دلیل روشن حذف کرده است. خانواده‌ها نگران‌اند؛ چطور در برابر این بی‌عدالتی می‌ایستی؟',
    choices: ['کنار خانواده می‌ایستم، واقعیت‌ها را با شاهدان ثبت می‌کنم و درخواست بازبینی منصفانه می‌دهم.', 'برای تلافی شایعه پخش می‌کنم و جمع را به درگیری می‌کشانم.'],
  },
}

const HOPE_GAIN: Record<TaskId, readonly [number, number]> = {
  neighbor: [2, 0], dialogue: [2, 0], message: [2, 0], garden: [2, 0], justice: [2, 0],
}
const TASK_OUTCOME: Partial<Record<TaskId, readonly [string, string]>> = {
  justice: [
    'با همبستگی و پیگیری مسالمت‌آمیز، درخواست بازبینی عادلانه مطرح شد.',
    'تلافی و شایعه به زیان خانواده‌ها تمام شد؛ ایستادگی مؤثر به حقیقت و همبستگی نیاز دارد.',
  ],
}

export class Game {
  mode: Mode = 'attract'
  run: RunState
  reducedMotion = false
  private readonly physics: Physics
  private readonly world: World
  private readonly player: Player
  private readonly cam: FollowCamera
  private readonly cores: Collectibles
  private readonly fx = new Effects()
  private simTime = 0
  private time = 0
  private tutorial: Hint | null = null
  private tutorialLook = 0
  private tutorialStart = new THREE.Vector3()
  private activeDialogue: DialoguePayload | null = null
  private activeActivity: ActivityPortalId | null = null
  private hope = 0
  private activities: HopeActivity[] = HOPE_ACTIVITIES.map(activity => ({ ...activity }))
  private readonly down = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    private readonly hooks: GameHooks,
  ) {
    this.physics = new Physics(CONFIG.player.gravity)
    this.world = new World(this.physics, renderer.shadowMapSize)
    this.player = new Player(this.physics, this.world.spawn, this.world.movers)
    this.cam = new FollowCamera(this.physics, this.player.collider)
    this.cores = new Collectibles(this.world.coreSpots)
    this.world.scene.add(this.player.root, this.player.shadowMesh, this.fx.mesh)
    this.run = this.newRun()
    this.loadActivityProgress()
    this.cam.reset(this.world.spawn, 0.05)
  }

  get hopeActivities(): readonly HopeActivity[] {
    return this.activities
  }

  completeActivity(id: HopeActivityId, score: number): void {
    const activity = this.activities.find(candidate => candidate.id === id)
    if (!activity) return
    activity.completed = true
    activity.score = Math.max(activity.score, Math.max(0, Math.floor(score)))
    this.saveActivityProgress()
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.camera
  }

  start(tutorial: boolean): void {
    tuning.activate('run')
    this.activeDialogue = null
    this.activeActivity = null
    this.hope = 0
    this.world.resetActivityTargets()
    this.world.interactables.forEach(task => { task.done = false; task.marker.visible = true })
    this.cores.reset()
    this.fx.clear()
    this.player.teleport(this.world.spawn)
    this.player.facing = 0
    this.cam.pitch = 0.32
    this.cam.reset(this.world.spawn, 0.05)
    this.run = this.newRun()
    this.world.setHope(0)
    this.mode = 'playing'
    this.input.endFrame()
    this.input.takeLook()
    this.tutorial = tutorial ? 'move' : null
    this.tutorialLook = 0
    this.tutorialStart.copy(this.world.spawn)
    this.hooks.hint(this.tutorial)
    this.hooks.dialogue(null)
    this.hooks.hope(this.hope)
    this.hooks.objective('به نخستین چراغ امید در کوچهٔ همدلی برو و با E تعامل کن.')
  }

  pause(): void {
    if (this.mode === 'playing' && !this.activeDialogue) this.mode = 'paused'
  }

  resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    this.input.endFrame()
    this.input.takeLook()
  }

  toTitle(): void {
    this.mode = 'attract'
    this.activeDialogue = null
    this.activeActivity = null
    this.hooks.hint(null)
    this.hooks.dialogue(null)
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
    const size = this.renderer.shadowMapSize
    const shadow = this.world.sun.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(size, size)
    this.world.scene.traverse(obj => {
      const material = (obj as THREE.Mesh).material
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true
    })
  }

  step(dt: number): void {
    this.simTime += dt
    const jumpPressed = this.input.consume('jump')
    const dashPressed = this.input.consume('dash')
    const interactPressed = this.input.consume('interact')
    const playing = this.mode === 'playing'

    this.world.stepMovers(this.simTime)
    const events: PlayerEvent[] = []
    if (playing && !this.activeDialogue) {
      this.player.step(dt, {
        moveX: this.input.move.x,
        moveY: this.input.move.y,
        sprint: this.input.held('sprint'),
        jumpPressed,
        jumpHeld: this.input.held('jump'),
        dashPressed,
      }, this.cam.yaw, events)
    }
    this.physics.step(dt)
    if (!playing) return

    const pos = this.player.position
    for (const e of events) this.onPlayerEvent(e, pos)
    if (!this.activeDialogue && this.activeActivity === 'puzzles' && dashPressed) {
      const piece = this.world.nearestActivityTarget(pos, 'puzzles')
      if (piece) {
        this.world.rotateActivityTarget(piece)
        this.hooks.popup('قطعه چرخید؛ حالا با E انتخابش کن.', this.project(piece.position), 'score')
      }
    }
    if (!this.activeDialogue && interactPressed) {
      if (this.activeActivity) {
        const target = this.world.nearestActivityTarget(pos, this.activeActivity)
        if (target && this.canCollectActivityTarget(target)) this.collectActivityTarget(target)
        else if (target) this.hooks.popup('هنوز ترتیب یا جهت درست نیست.', this.project(target.position), 'hurt')
      } else {
        const nearby = this.nearestTask(pos)
        if (nearby) this.openDialogue(nearby)
        else {
          const portal = this.nearestPortal(pos)
          if (portal) this.enterActivity(portal.id)
        }
      }
    }

    const next = tick(this.run, dt)
    this.run = { ...next, timeLeft: Math.max(1, next.timeLeft) }
    this.run.unranked ||= tuning.unranked
    this.updateTutorial(pos)
    if (this.tutorial === 'interact' && this.activeDialogue) {
      this.advanceTutorial(null)
      this.hooks.tutorialDone()
    }

    if (pos.y < CONFIG.run.killY) {
      this.player.teleport(this.world.spawn)
      this.hooks.popup('بازگشت به میدان', this.project(this.world.spawn), 'hurt')
    }
  }

  render(alpha: number, frameSeconds: number): void {
    this.time += frameSeconds
    this.physics.sync(alpha)
    const target = this.player.root.position
    if (this.mode === 'attract') {
      const t = this.time * 0.055 + 0.6
      const cam = this.cam.camera
      cam.position.set(Math.sin(t) * 38, 18 + Math.sin(this.time * 0.16) * 1.8, Math.cos(t) * 38)
      cam.lookAt(0, 2.5, 0)
    } else {
      const look = this.activeDialogue ? { x: 0, y: 0 } : this.input.takeLook()
      if (this.mode === 'playing' && this.tutorial === 'look') {
        this.tutorialLook += Math.abs(look.x) + Math.abs(look.y)
        if (this.tutorialLook > 0.05) this.advanceTutorial('jump')
      }
      this.cam.update(target, look, frameSeconds, false, this.reducedMotion)
    }
    this.player.animate(frameSeconds, this.time, false, this.groundBelow(target))
    this.fx.update(frameSeconds)
    this.world.update(frameSeconds, target)
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  choose(index: number): void {
    const dialogue = this.activeDialogue
    if (!dialogue || index < 0 || index >= dialogue.choices.length) return
    const gain = HOPE_GAIN[dialogue.taskId][index]
    const outcome = TASK_OUTCOME[dialogue.taskId]?.[index]
    const task = this.world.interactables.find(x => x.id === dialogue.taskId)
    if (!task || task.done) return
    this.completeTask(task, gain, outcome)
    this.activeDialogue = null
    this.hooks.dialogue(null)
    this.input.endFrame()
  }

  enterActivity(id: ActivityPortalId): void {
    const total = this.world.activityTargets.filter(target => target.activity === id).length
    this.activeActivity = total > 0 ? id : null
    this.hooks.activity(id)
    if (this.activeActivity) this.hooks.objective(`مینی‌گیم سه‌بعدی: ${total} هدف نورانی را پیدا کن و با E انتخاب کن.`)
  }

  private collectActivityTarget(target: ActivityTarget): void {
    this.world.collectActivityTarget(target)
    const remaining = this.world.activityTargets.filter(item => item.activity === target.activity && !item.done).length
    const correct = target.correct !== false
    this.hooks.popup(correct ? '+۵۰ نور فعالیت' : 'پاسخ نادرست؛ دوباره با دقت نگاه کن.', this.project(target.position), correct ? 'score' : 'hurt')
    if (remaining === 0) {
      const total = this.world.activityTargets.filter(item => item.activity === target.activity).length
      const score = this.world.activityTargets.filter(item => item.activity === target.activity && item.correct !== false).length * 50
      this.completeActivity(target.activity, score || total * 25)
      this.activeActivity = null
      this.hooks.objective('مینی‌گیم سه‌بعدی کامل شد؛ برای ادامه، از دکمهٔ بازگشت استفاده کن.')
    } else this.hooks.objective(`هدف بعدی: ${remaining} مورد سه‌بعدی باقی مانده است.`)
  }

  private canCollectActivityTarget(target: ActivityTarget): boolean {
    if (target.activity === 'puzzles') return Math.abs(Math.sin(target.mesh.rotation.y)) > 0.7
    if (target.activity === 'knowledge') return true
    if (target.activity !== 'lights') return true
    const order = ['light--1.4', 'light--0.7', 'light-0.7', 'light-1.4']
    const collected = this.world.activityTargets.filter(item => item.activity === 'lights' && item.done).length
    return target.id === order[collected]
  }

  compass(): Compass | null {
    const pos = this.player.root.position
    let best: THREE.Vector3 | undefined
    let bestD = Infinity
    for (const c of this.cores.remaining()) {
      const d = c.distanceToSquared(pos)
      if (d < bestD) { bestD = d; best = c }
    }
    if (!best) return null
    const toCore = Math.atan2(-(best.x - pos.x), -(best.z - pos.z))
    let angle = toCore - this.cam.yaw
    angle = Math.atan2(Math.sin(angle), Math.cos(angle))
    return { angle, distance: Math.sqrt(bestD), rise: best.y - pos.y }
  }

  private newRun(): RunState {
    return { ...createRun(this.world.interactables.length), timeLeft: 999, total: this.world.interactables.length }
  }

  private loadActivityProgress(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(ACTIVITY_PROGRESS_KEY) ?? '[]') as Array<Partial<HopeActivity>>
      for (const item of saved) {
        const activity = this.activities.find(candidate => candidate.id === item.id)
        if (activity) {
          activity.completed = item.completed === true
          activity.score = Number.isFinite(item.score) ? Math.max(0, Number(item.score)) : 0
        }
      }
    } catch {
      // ذخیرهٔ پیشرفت اختیاری است؛ بازی بدون localStorage نیز باید اجرا شود.
    }
  }

  private saveActivityProgress(): void {
    try {
      localStorage.setItem(ACTIVITY_PROGRESS_KEY, JSON.stringify(this.activities.map(({ id, completed, score }) => ({ id, completed, score }))))
    } catch {
      // محیط‌های محدود یا حالت خصوصی مرورگر ممکن است ذخیره‌سازی را مسدود کنند.
    }
  }

  private nearestTask(pos: THREE.Vector3): TaskSpot | undefined {
    let best: TaskSpot | undefined
    let bestDistance = 3.1
    for (const task of this.world.interactables) {
      if (task.done) continue
      const distance = task.position.distanceTo(pos)
      if (distance < bestDistance) { best = task; bestDistance = distance }
    }
    return best
  }

  private nearestPortal(pos: THREE.Vector3): ActivityPortal | undefined {
    let best: ActivityPortal | undefined
    let bestDistance = 2.8
    for (const portal of this.world.activityPortals) {
      const distance = portal.position.distanceTo(pos)
      if (distance < bestDistance) { best = portal; bestDistance = distance }
    }
    return best
  }

  private openDialogue(task: TaskSpot): void {
    this.activeDialogue = DIALOGUES[task.id]
    this.hooks.dialogue(this.activeDialogue)
    this.hooks.objective(`مأموریت: ${task.title}`)
  }

  private completeTask(task: TaskSpot, gain: number, outcome?: string): void {
    task.done = true
    this.world.completeTask(task.id)
    const city = this.activities.find(activity => activity.id === 'city')
    if (city) {
      city.score += gain * 100
      city.completed = this.world.interactables.every(candidate => candidate.done)
      this.saveActivityProgress()
    }
    this.cores.collect(task.position, 2.2)
    this.hope += gain
    this.world.setHope(this.hope)
    this.run = { ...this.run, collected: this.run.collected + 1, score: this.hope * 100 }
    this.hooks.hope(this.hope)
    this.hooks.popup(gain > 0 ? `+${gain} نور امید` : 'یک انتخاب تازه', this.project(task.position), 'score')
    const remaining = this.world.interactables.find(x => !x.done)
    const nextObjective = remaining ? `چراغ بعدی: ${remaining.title}` : 'همهٔ چراغ‌ها روشن شدند؛ پایان روایت را ببین.'
    this.hooks.objective(outcome ? `${outcome} ${nextObjective}` : nextObjective)
    if (this.run.collected >= this.run.total) {
      this.run = { ...this.run, phase: 'won', timeBonus: 0, lifeBonus: 0 }
      this.mode = 'ended'
      this.hooks.hint(null)
      this.audio.play('win')
      this.hooks.end(this.run)
    }
  }

  private onPlayerEvent(e: PlayerEvent, pos: THREE.Vector3): void {
    const feet = pos.clone().setY(pos.y - CONFIG.player.halfHeight - CONFIG.player.radius)
    if (e.type === 'jump') {
      this.audio.play('jump')
      this.fx.puff(feet, 0.3)
      if (this.tutorial === 'jump') this.advanceTutorial('interact')
    }
    else if (e.type === 'land') { this.audio.play('land'); this.fx.puff(feet, e.impact) }
    else if (e.type === 'dash') { this.audio.play('dash'); this.fx.burst(pos, '#ffce69', 10, 3) }
  }

  private updateTutorial(pos: THREE.Vector3): void {
    if (this.tutorial === 'move' && pos.distanceTo(this.tutorialStart) > 2.2) this.advanceTutorial(this.input.method === 'touch' ? 'jump' : 'look')
  }

  private advanceTutorial(next: Hint | null): void {
    this.tutorial = next
    this.tutorialLook = 0
    this.hooks.hint(next)
  }

  private groundBelow(p: THREE.Vector3): number | null {
    this.down.origin = { x: p.x, y: p.y, z: p.z }
    const hit = this.physics.world.castRay(this.down, 30, true, undefined, undefined, this.player.collider)
    return hit ? p.y - hit.timeOfImpact : null
  }

  project(world: THREE.Vector3): { x: number; y: number } {
    const v = world.clone().project(this.cam.camera)
    const canvas = this.renderer.canvas
    return { x: ((v.x + 1) / 2) * canvas.clientWidth, y: ((1 - v.y) / 2) * canvas.clientHeight }
  }
}
