import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RAPIER, type Physics } from '../engine/physics'

export type TaskId = 'neighbor' | 'dialogue' | 'message' | 'garden' | 'justice'
export type TaskSpot = { id: TaskId; title: string; position: THREE.Vector3; marker: THREE.Group; done: boolean }
export type ActivityPortalId = 'city' | 'knowledge' | 'puzzles' | 'lights' | 'workshop' | 'journal'
export type ActivityPortal = { id: ActivityPortalId; title: string; position: THREE.Vector3; group: THREE.Group }
export type ActivityTarget = { id: string; activity: ActivityPortalId; position: THREE.Vector3; mesh: THREE.Mesh; done: boolean; correct?: boolean }
export type MovingPlatform = { mesh: THREE.Mesh; body: RAPIER.RigidBody; from: THREE.Vector3; to: THREE.Vector3; period: number; phase: number; delta: THREE.Vector3; half: THREE.Vector3 }
export type DroneRoute = { center: THREE.Vector3; radius: number; phase: number; dir: 1 | -1 }

// Kept as pure compatibility helpers for the starter's unit tests; the live game uses a grounded city.
export const ISLANDS = [
  { x: 0, z: 0, top: 0, r: 7, cores: 2 }, { x: 15, z: 3, top: 1.5, r: 4, cores: 2 },
  { x: 24, z: -8, top: 3.2, r: 3.5, cores: 2 }, { x: 14, z: -19, top: 4.8, r: 4.5, cores: 2 },
  { x: 0, z: -27, top: 6.5, r: 5, cores: 2 }, { x: -15, z: -16, top: 4.5, r: 4, cores: 2 },
  { x: -23, z: 1, top: 2.8, r: 3.5, cores: 2 }, { x: -11, z: 17, top: 1.2, r: 4.5, cores: 2 },
  { x: 7, z: 17, top: 2.5, r: 3.5, cores: 2 }, { x: 0, z: -12, top: 10.5, r: 3, cores: 3 },
] as const

export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function planStones(a: typeof ISLANDS[number], b: typeof ISLANDS[number]): { x: number; z: number; top: number }[] {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const d = Math.hypot(dx, dz)
  const gap = d - a.r - b.r
  const dy = b.top - a.top
  let n = 0
  while ((gap - n * 1.8) / (n + 1) > 2.3 || Math.abs(dy) / (n + 1) > 1.05) n += 1
  const g = (gap - n * 1.8) / (n + 1)
  const out: { x: number; z: number; top: number }[] = []
  for (let i = 1; i <= n; i += 1) {
    const along = a.r + g * i + 1.8 * (i - 0.5)
    out.push({ x: a.x + (dx / d) * along, z: a.z + (dz / d) * along, top: a.top + (dy * i) / (n + 1) })
  }
  return out
}

const COLORS = {
  night: new THREE.Color('#071827'),
  sky: new THREE.Color('#183a54'),
  ground: new THREE.Color('#c9ad83'),
  road: new THREE.Color('#5a6170'),
  roadEdge: new THREE.Color('#8f9ba0'),
  wall: new THREE.Color('#c9a779'),
  wall2: new THREE.Color('#a9785b'),
  window: new THREE.Color('#ffd98a'),
  teal: new THREE.Color('#3d8f93'),
  leaf: new THREE.Color('#387d64'),
  leaf2: new THREE.Color('#5fa26b'),
  wood: new THREE.Color('#684b3b'),
  gold: new THREE.Color('#ffce69'),
  blue: new THREE.Color('#81d7df'),
  pink: new THREE.Color('#f4a4a4'),
}

const materialCache = new Map<string, THREE.MeshStandardMaterial>()
function mat(color: THREE.Color | string, roughness = 0.86, emissive = false): THREE.MeshStandardMaterial {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color)
  const key = `${c.getHexString()}:${roughness}:${emissive}`
  const existing = materialCache.get(key)
  if (existing) return existing
  const material = new THREE.MeshStandardMaterial({
    color: c,
    roughness,
    metalness: 0,
    emissive: emissive ? c : undefined,
    emissiveIntensity: emissive ? 1.4 : 0,
  })
  materialCache.set(key, material)
  return material
}

function flat(color: THREE.Color | string): THREE.MeshStandardMaterial {
  return mat(color, 0.92)
}

export function glow(color: THREE.Color | string, intensity = 2.2): THREE.MeshStandardMaterial {
  const m = mat(color, 0.35, true)
  m.emissiveIntensity = intensity
  return m
}

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly spawn = new THREE.Vector3(0, 1.2, 13)
  readonly coreSpots: THREE.Vector3[] = []
  readonly droneRoutes: DroneRoute[] = []
  readonly movers: MovingPlatform[] = []
  readonly interactables: TaskSpot[] = []
  readonly activityPortals: ActivityPortal[] = []
  readonly activityTargets: ActivityTarget[] = []
  private readonly hopeLamps: THREE.PointLight[] = []
  private readonly lampMeshes: THREE.Mesh[] = []
  private readonly markerMaterials = new Map<TaskId, THREE.MeshStandardMaterial>()
  private elapsed = 0

  constructor(private readonly physics: Physics, shadowMapSize: number) {
    this.scene.background = COLORS.sky.clone()
    this.scene.fog = new THREE.Fog(COLORS.sky, 42, 120)
    this.scene.add(new THREE.HemisphereLight('#d9f2ff', '#243544', 1.55))
    this.sun = new THREE.DirectionalLight('#ffe3b0', 2.1)
    this.sun.position.set(-24, 34, 18)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.sun.shadow.camera.left = -42
    this.sun.shadow.camera.right = 42
    this.sun.shadow.camera.top = 42
    this.sun.shadow.camera.bottom = -42
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 100
    this.sun.shadow.bias = -0.00035
    this.sun.shadow.normalBias = 0.03
    this.scene.add(this.sun, this.sun.target)

    this.addGround()
    this.addRoads()
    this.addSquare()
    this.addActivityPortals()
    this.addBuildings()
    this.addPark()
    this.addLampposts()
    this.addTownTrees()
    this.addTask('neighbor', 'کوچهٔ همدلی', new THREE.Vector3(-14, 0, 5), '#f4a4a4')
    this.addTask('dialogue', 'میدان گفت‌وگو', new THREE.Vector3(13, 0, 4), '#81d7df')
    this.addTask('message', 'خانهٔ فرهنگ', new THREE.Vector3(13, 0, -13), '#ffce69')
    this.addTask('garden', 'باغ محله', new THREE.Vector3(-13, 0, -13), '#92e28e')
    this.addTask('justice', 'میدان دادخواهی', new THREE.Vector3(0, 0, 22), '#ff8364')
    this.addDistantSkyline()
    void this.addGeneratedGuides()
  }

  update(dt: number, focus: THREE.Vector3): void {
    this.elapsed += dt
    for (const spot of this.interactables) {
      const pulse = 1 + Math.sin(this.elapsed * 2.5 + spot.position.x) * 0.08
      spot.marker.scale.setScalar(spot.done ? 0.001 : pulse)
      spot.marker.rotation.y += dt * 0.35
    }
    for (const [index, portal] of this.activityPortals.entries()) {
      portal.group.position.y = Math.sin(this.elapsed * 1.5 + index) * 0.04
      portal.group.rotation.y += dt * 0.12
    }
    for (const target of this.activityTargets) {
      if (!target.done) {
        target.mesh.position.y += Math.sin(this.elapsed * 2 + target.position.x) * 0.002
        if (target.activity !== 'puzzles') target.mesh.rotation.y += dt * 0.7
      }
    }
    for (const [index, lamp] of this.hopeLamps.entries()) {
      lamp.intensity *= 0.99
      lamp.intensity += 0.22 + Math.sin(this.elapsed * 1.3 + index) * 0.03
    }
    this.sun.position.set(focus.x - 26, focus.y + 34, focus.z + 18)
    this.sun.target.position.copy(focus)
  }

  stepMovers(_elapsed: number): void {
    // The city is grounded; this hook remains for the shared starter interface.
  }

  setHope(value: number): void {
    const level = THREE.MathUtils.clamp(value / 10, 0, 1)
    for (const [i, lamp] of this.hopeLamps.entries()) {
      lamp.intensity = 1.5 + level * 5.8 + (i % 2) * 0.4
    }
    for (const mesh of this.lampMeshes) {
      const material = mesh.material as THREE.MeshStandardMaterial
      material.emissiveIntensity = 1.2 + level * 4.5
    }
    this.scene.fog?.color.lerpColors(COLORS.night, new THREE.Color('#28506a'), level * 0.55)
  }

  completeTask(id: TaskId): void {
    const task = this.interactables.find(x => x.id === id)
    if (!task) return
    task.done = true
    task.marker.visible = false
  }

  resetActivityTargets(): void {
    for (const target of this.activityTargets) {
      target.done = false
      target.mesh.visible = true
    }
  }

  nearestActivityTarget(pos: THREE.Vector3, activity: ActivityPortalId): ActivityTarget | undefined {
    let best: ActivityTarget | undefined
    let bestDistance = 2.2
    for (const target of this.activityTargets) {
      if (target.activity !== activity || target.done) continue
      const distance = target.position.distanceTo(pos)
      if (distance < bestDistance) { best = target; bestDistance = distance }
    }
    return best
  }

  collectActivityTarget(target: ActivityTarget): void {
    target.done = true
    target.mesh.visible = false
  }

  rotateActivityTarget(target: ActivityTarget): void {
    target.mesh.rotation.y += Math.PI / 2
  }

  private addGround(): void {
    const ground = new THREE.Mesh(new THREE.BoxGeometry(72, 1, 72), flat(COLORS.ground))
    ground.position.y = -0.5
    ground.receiveShadow = true
    this.scene.add(ground)
    this.physics.addStaticBox(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(72, 1, 72))

    const plaza = new THREE.Mesh(new THREE.CircleGeometry(18, 48), flat('#d7bf98'))
    plaza.rotation.x = -Math.PI / 2
    plaza.position.y = 0.015
    plaza.receiveShadow = true
    this.scene.add(plaza)
  }

  private addRoads(): void {
    const roads = [
      [0, 0, 5, 62],
      [0, 0, 62, 5],
      [-13, 0, 5, 34],
      [13, 0, 5, 34],
      [0, 0, 5, 34],
    ] as const
    for (const [x, y, w, d] of roads) {
      const road = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), flat(COLORS.road))
      road.position.set(x, y + 0.03, 0)
      road.receiveShadow = true
      this.scene.add(road)
      for (let z = -d / 2 + 2; z < d / 2; z += 4) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 1.8), flat('#d9c489'))
        stripe.position.set(x, 0.065, z)
        this.scene.add(stripe)
      }
    }
  }

  private addSquare(): void {
    const fountain = new THREE.Group()
    fountain.position.set(0, 0, 0)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.5, 0.4, 32), flat('#aeb4af'))
    base.position.y = 0.2
    const water = new THREE.Mesh(new THREE.CylinderGeometry(3.75, 3.75, 0.06, 32), new THREE.MeshStandardMaterial({ color: '#6fcbd0', roughness: 0.18, metalness: 0.05 }))
    water.position.y = 0.43
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 2.2, 12), flat('#d4c2a8'))
    pillar.position.y = 1.45
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.1, 0.22, 24), flat('#d4c2a8'))
    bowl.position.y = 2.35
    fountain.add(base, water, pillar, bowl)
    fountain.traverse(o => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true } })
    this.scene.add(fountain)
    const waterLight = new THREE.PointLight('#86e6e8', 1.4, 10, 2)
    waterLight.position.set(0, 1.4, 0)
    this.scene.add(waterLight)
  }

  private addBuildings(): void {
    const buildings = [
      [-22, -18, 9, 10, 8, COLORS.wall2], [22, -18, 9, 10, 7, COLORS.wall],
      [-22, 18, 9, 10, 7, COLORS.wall], [22, 18, 9, 10, 9, COLORS.wall2],
      [-31, 0, 6, 14, 10, COLORS.wall2], [31, 0, 6, 14, 8, COLORS.wall],
      [-6, -29, 10, 7, 6, COLORS.wall], [6, -29, 10, 7, 8, COLORS.wall2],
    ] as const
    for (const [x, z, width, depth, height, color] of buildings) this.addBuilding(x, z, width, depth, height, color)
  }

  private addBuilding(x: number, z: number, width: number, depth: number, height: number, color: THREE.Color): void {
    const group = new THREE.Group()
    group.position.set(x, height / 2, z)
    const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), flat(color))
    body.castShadow = true
    body.receiveShadow = true
    group.add(body)
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(width, depth) * 0.72, 1.7, 4), flat('#4d5360'))
    roof.rotation.y = Math.PI / 4
    roof.position.y = height / 2 + 0.9
    roof.castShadow = true
    group.add(roof)
    const front = z > 0 ? -depth / 2 - 0.035 : depth / 2 + 0.035
    for (let row = 0; row < Math.max(1, Math.floor(height / 2.5)); row += 1) {
      for (let col = -1; col <= 1; col += 1) {
        const window = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 0.06), glow(COLORS.window, 1.5))
        window.position.set(col * 2.1, -height / 2 + 2 + row * 2.3, front)
        group.add(window)
      }
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.4, 0.08), flat(COLORS.wood))
    door.position.set(0, -height / 2 + 1.2, front)
    group.add(door)
    this.scene.add(group)
    this.physics.addStaticBox(new THREE.Vector3(x, height / 2, z), new THREE.Vector3(width, height, depth))
  }

  private addPark(): void {
    const park = new THREE.Mesh(new THREE.BoxGeometry(18, 0.08, 13), flat('#7fa66b'))
    park.position.set(-13, 0.09, -13)
    park.receiveShadow = true
    this.scene.add(park)
    const path = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 13), flat('#dbc796'))
    path.position.set(-13, 0.15, -13)
    this.scene.add(path)
    for (let i = 0; i < 7; i += 1) {
      const x = -20 + (i % 3) * 6
      const z = -18 + Math.floor(i / 3) * 5
      this.addTree(x, z, 0.9 + (i % 2) * 0.12)
    }
    const bench = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.28, 0.7), flat(COLORS.wood))
    bench.position.set(-13, 0.9, -9)
    this.scene.add(bench)
    this.physics.addStaticBox(new THREE.Vector3(-13, 0.45, -9), new THREE.Vector3(3.2, 0.9, 0.7))
  }

  private addLampposts(): void {
    const points = [[-8, 8], [8, 8], [-8, -6], [8, -6], [0, -19], [-19, 0], [19, 0]]
    for (const [x, z] of points) {
      const post = new THREE.Group()
      post.position.set(x, 0, z)
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 3.3, 8), flat('#3f4a53'))
      stem.position.y = 1.65
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), glow(COLORS.gold, 2.4))
      cap.position.y = 3.35
      post.add(stem, cap)
      this.scene.add(post)
      const light = new THREE.PointLight(COLORS.gold, 1.7, 9, 2)
      light.position.set(x, 3.35, z)
      this.hopeLamps.push(light)
      this.lampMeshes.push(cap)
      this.scene.add(light)
    }
  }

  private addTownTrees(): void {
    for (const [x, z] of [[-8, 17], [8, 17], [-27, 9], [27, 9], [-27, -7], [27, -7]] as const) this.addTree(x, z, 1.15)
  }

  private addTree(x: number, z: number, scale: number): void {
    const group = new THREE.Group()
    group.position.set(x, 0, z)
    group.scale.setScalar(scale)
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2.4, 8), flat(COLORS.wood))
    trunk.position.y = 1.2
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 1), flat(COLORS.leaf))
    leaves.position.y = 2.55
    const leaves2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), flat(COLORS.leaf2))
    leaves2.position.set(0.3, 3.3, 0.05)
    group.add(trunk, leaves, leaves2)
    group.traverse(o => { if (o instanceof THREE.Mesh) o.castShadow = true })
    this.scene.add(group)
    this.physics.addStaticCylinder(new THREE.Vector3(x, 1.2 * scale, z), 0.35 * scale, 2.4 * scale)
  }

  private addTask(id: TaskId, title: string, position: THREE.Vector3, color: string): void {
    const marker = new THREE.Group()
    marker.position.copy(position).setY(0.2)
    const material = glow(color, 3.5)
    this.markerMaterials.set(id, material)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.07, 8, 28), material)
    ring.rotation.x = -Math.PI / 2
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0), material)
    gem.position.y = 0.65
    marker.add(ring, gem)
    this.scene.add(marker)
    const task: TaskSpot = { id, title, position: position.clone(), marker, done: false }
    this.interactables.push(task)
    this.coreSpots.push(position.clone().setY(1.1))
  }

  private addActivityPortals(): void {
    const portals: Array<[ActivityPortalId, string, number, number, string]> = [
      ['knowledge', 'تالار دانایی', -7, -1, '#81d7df'], ['puzzles', 'باغ پازل‌ها', 7, -1, '#f4a4a4'],
      ['lights', 'مسیر چراغ‌ها', 0, 9, '#ffce69'], ['workshop', 'کارگاه آثار', 0, -9, '#92e28e'],
      ['journal', 'دفتر پیشرفت', 7, 9, '#c8a8ff'], ['city', 'شهر امید', -7, 9, '#ffd35c'],
    ]
    for (const [id, title, x, z, color] of portals) {
      const group = new THREE.Group(); group.position.set(x, 0, z)
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.5, 0.28, 16), flat('#4b5262')); base.position.y = 0.14
      const arch = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.12, 8, 24, Math.PI), glow(color, 2.7)); arch.rotation.z = Math.PI; arch.position.y = 1.35
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.32), glow(color, 3.4)); crystal.position.y = 1.8
      const sign = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.42, 0.08), flat('#263449')); sign.position.set(0, 2.35, 0)
      group.add(base, arch, crystal, sign); group.traverse(o => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true } })
      this.addPortalDetails(group, id, color)
      this.scene.add(group); this.activityPortals.push({ id, title, position: new THREE.Vector3(x, 0, z), group })
    }
  }

  private addPortalDetails(group: THREE.Group, id: ActivityPortalId, color: string): void {
    const accent = glow(color, 2.4)
    const roomFloor = new THREE.Mesh(new THREE.CircleGeometry(2.45, 24), flat('#344657'))
    roomFloor.rotation.x = -Math.PI / 2; roomFloor.position.y = 0.03; group.add(roomFloor)
    for (const [x, z] of [[-2.1, -1.8], [2.1, -1.8], [-2.1, 1.8], [2.1, 1.8]] as const) {
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 1.15, 8), accent)
      beacon.position.set(x, 0.58, z); group.add(beacon)
    }
    if (id === 'knowledge') {
      for (const x of [-1.25, 1.25]) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.7, 10), flat('#d7c39b'))
        pillar.position.set(x, 0.9, 0.1); group.add(pillar)
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), accent)
        orb.position.set(x, 1.85, 0.1); group.add(orb)
        this.addActivityTarget(id, `knowledge-${x}`, group, orb, x < 0)
      }
    } else if (id === 'puzzles') {
      for (const [x, z, rotation] of [[-1.15, 0.15, 0.2], [1.15, 0.15, -0.25], [0, -0.9, 0.1]] as const) {
        const piece = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.68), accent)
        piece.position.set(x, 0.48, z); piece.rotation.y = rotation; group.add(piece)
        this.addActivityTarget(id, `puzzle-${x}-${z}`, group, piece)
      }
    } else if (id === 'lights') {
      for (const z of [-1.4, -0.7, 0.7, 1.4]) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), accent)
        lamp.position.set(0, 0.6, z); group.add(lamp)
        this.addActivityTarget(id, `light-${z}`, group, lamp)
      }
      const path = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 3.6), accent)
      path.position.y = 0.08; group.add(path)
    } else if (id === 'workshop') {
      const table = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.16, 0.9), flat('#684b3b'))
      table.position.y = 0.75; group.add(table)
      for (const x of [-0.65, 0.65]) for (const z of [-0.28, 0.28]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), flat('#4f392d'))
        leg.position.set(x, 0.38, z); group.add(leg)
      }
      const card = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 0.45), flat('#fff0c7'))
      card.position.set(0, 0.87, 0); card.rotation.y = -0.15; group.add(card)
      this.addActivityTarget(id, 'workshop-card', group, card)
    } else if (id === 'journal') {
      const book = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.18, 0.85), flat('#6d4a83'))
      book.position.y = 0.55; book.rotation.y = -0.2; group.add(book)
      const badge = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.07, 8, 16), accent)
      badge.position.set(0, 0.78, 0); badge.rotation.x = Math.PI / 2; group.add(badge)
      this.addActivityTarget(id, 'journal-badge', group, badge)
    } else if (id === 'city') {
      const map = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.08, 0.95), flat('#d7bf98'))
      map.position.y = 0.62; group.add(map)
      for (const [x, z] of [[-0.4, -0.2], [0.35, -0.05], [0.05, 0.28]] as const) {
        const pin = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.35, 8), accent)
        pin.position.set(x, 0.84, z); group.add(pin)
      }
    }
  }

  private addActivityTarget(activity: ActivityPortalId, id: string, group: THREE.Group, mesh: THREE.Mesh, correct = true): void {
    this.activityTargets.push({
      id,
      activity,
      mesh,
      position: new THREE.Vector3(group.position.x + mesh.position.x, mesh.position.y, group.position.z + mesh.position.z),
      done: false,
      correct,
    })
  }

  private addDistantSkyline(): void {
    const skyline = new THREE.Group()
    for (let i = 0; i < 18; i += 1) {
      const angle = (i / 18) * Math.PI * 2
      const radius = 46 + (i % 3) * 4
      const height = 4 + (i % 5) * 2
      const block = new THREE.Mesh(new THREE.BoxGeometry(5, height, 5), flat(i % 2 ? '#2b5262' : '#315d68'))
      block.position.set(Math.sin(angle) * radius, height / 2 - 1, Math.cos(angle) * radius)
      skyline.add(block)
    }
    this.scene.add(skyline)
  }

  private async addGeneratedGuides(): Promise<void> {
    try {
      const url = new URL('../../assets/models/resident-guide.glb', import.meta.url).href
      const gltf = await new GLTFLoader().loadAsync(url)
      const positions = [[-14, 0, 5], [13, 0, 4], [13, 0, -13], [-13, 0, -13], [0, 0, 22]] as const
      positions.forEach(([x, y, z], index) => {
        const resident = gltf.scene.clone(true)
        resident.position.set(x, y, z)
        resident.rotation.y = index % 2 === 0 ? 0.4 : -0.4
        resident.scale.setScalar(1.15)
        resident.traverse(object => {
          if (object instanceof THREE.Mesh) {
            object.castShadow = true
            object.receiveShadow = true
          }
        })
        this.scene.add(resident)
      })
    } catch {
      // The procedural marker remains usable if the optional generated model cannot load.
    }
  }
}
