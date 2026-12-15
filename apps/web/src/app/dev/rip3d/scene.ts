import * as T from "three";
import { foilMaterial } from "@/components/rip3d/pack-mesh";
import { CAMERA, type Rect, slabTarget } from "@/lib/rip3d/handover";
import { bodyDepth, POUCH } from "@/lib/rip3d/pouch";
import { PACK_REST } from "@/lib/rip3d/stage";
import { clamp, pose, type Study } from "./motion";

// Each sheet keeps the UVs of its own section of the printed wrapper.
function sheet(start: number, end: number, material: T.Material) {
  const geometry = new T.PlaneGeometry(1, 1, 44, start === 0 ? 72 : 6);
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, start + (end - start) * uv.getY(i));
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

export function createScene(
  canvas: HTMLCanvasElement,
  kind: Study,
  face: HTMLImageElement,
  card: HTMLImageElement,
) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(CAMERA.fov, 1, 0.1, 20);
  camera.position.z = CAMERA.z;
  const key = new T.DirectionalLight(0xfff7e6, 2.1);
  const rim = new T.DirectionalLight(0xbfffe5, 1.6);
  rim.position.set(-4, 2, 1);
  scene.add(key, rim, new T.HemisphereLight(0xffffff, 0x798caa, 1.5));
  const texture = (image: HTMLImageElement) => {
    const map = new T.Texture(image);
    map.colorSpace = T.SRGBColorSpace;
    map.needsUpdate = true;
    return map;
  };
  const print = texture(face);
  const art = texture(card);
  const foil = foilMaterial(print);
  foil.side = T.DoubleSide;
  foil.roughness = 0.32;
  foil.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        "#include <map_fragment>\nif(!gl_FrontFacing) diffuseColor.rgb=vec3(0.58,0.62,0.64);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\nif(!gl_FrontFacing) totalEmissiveRadiance=vec3(0.0);",
      );
  };
  const wrap = new T.Group();
  const body = sheet(0, kind === "snap" ? POUCH.tearV : 1, foil);
  const strip = kind === "snap" ? sheet(POUCH.tearV, 1, foil) : null;
  wrap.add(body);
  if (strip) wrap.add(strip);
  scene.add(wrap);
  const slab = new T.Group();
  const glass = new T.MeshStandardMaterial({ color: 0xd4efff, metalness: 0.62, roughness: 0.2 });
  const edge = new T.Mesh(new T.BoxGeometry(0.98, 0.98, 0.034), glass);
  edge.position.z = -0.019;
  const front = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial({ map: art, alphaTest: 0.5 }));
  const uniforms = { sweep: { value: 0 }, strength: { value: 0 } };
  const shine = new T.Mesh(
    new T.PlaneGeometry(),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader:
        "varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "varying vec2 v; uniform float sweep,strength; void main(){float d=abs(v.x*.64+v.y-sweep); gl_FragColor=vec4(1.,.98,.92,strength*(.26*exp(-45.*d*d)+.3*exp(-2400.*d*d)));}",
    }),
  );
  shine.position.z = 0.001;
  slab.add(edge, front, shine);
  scene.add(slab);
  let resting = false;
  function resize() {
    resting = false;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  resize();
  renderer.compile(scene, camera);
  function renderPose(ms: number, pull: number, force: number, side: number, rect: Rect | undefined) {
    const atRest = ms === 0 && pull < 0.001;
    if (resting && atRest) return;
    resting = atRest;

    const { tension, flight, land, clear, tilt } = pose(kind, ms, pull);
    const snap = kind === "snap";
    const peel = kind === "peel";
    const strain = tension * (1 - clear);
    const flick = clamp(flight * 2.8);

    key.position.set(side * (3 - 6 * tension), 3, 4);
    wrap.visible = clear < 1;
    wrap.scale.setScalar(PACK_REST.scale * (1 - (snap ? 0.36 : 0.09) * clear));
    wrap.position.set(0, PACK_REST.y - (peel ? 0.45 : 2.9) * clear + (snap ? 0.054 : -0.045) * strain, 0.16);
    wrap.rotation.set(0, -0.065 * side * strain * force, (snap ? -0.22 * clear : 0) * side * force);
    function bend(mesh: typeof body, ribbon: boolean) {
      const pos = mesh.geometry.getAttribute("position");
      const uv = mesh.geometry.getAttribute("uv");
      for (let i = 0; i < pos.count; i++) {
        const u = uv.getX(i),
          v = uv.getY(i);
        const across = side > 0 ? u : 1 - u;
        let x = u - 0.5,
          y = (v - 0.5) * POUCH.height,
          z = bodyDepth(u, v) * 0.62;
        const crease = (1 - v) * 10 + across * 3 - tension * 4;
        z += 0.018 * strain * force * Math.sin(crease * 3) * v ** 4;
        if (peel) {
          // Roll the sheet over a moving diagonal cylinder, then let the loose end hang.
          const d = Math.max(0, 0.39 * tension + 2.03 * clear - 0.34 * across - (1 - v) * POUCH.height);
          const radius = 0.082;
          const arc = Math.min(Math.PI, d / radius);
          const fold = d - radius * Math.sin(arc) + Math.max(0, d - radius * Math.PI) * 0.38;
          x += side * 0.22 * fold;
          y -= fold;
          z += radius * (1 - Math.cos(arc)) + 0.06 * d;
        } else if (ribbon) {
          const lifted = clamp((tension - across * 0.78) * 4);
          x += side * (0.095 * tension * (1 - across) + flick * flick * 1.85);
          y += lifted * (0.13 * (1 - across) + 0.05) + flick * 0.36;
          z += lifted * (0.08 + 0.1 * Math.sin(across * 5 + flick * 6) * force);
        } else if (!snap) {
          y -= 0.09 * strain * v ** 3;
          z += 0.055 * strain * v ** 3;
        }
        pos.setXYZ(i, x, y, z);
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
    if (wrap.visible) {
      bend(body, false);
      if (strip) {
        strip.visible = flick < 1;
        if (strip.visible) bend(strip, true);
      }
    }
    slab.visible = flight > 0 && !!rect;
    if (rect && slab.visible) {
      const goal = slabTarget(rect, { width: innerWidth, height: innerHeight });
      const height = (0.77 * card.height) / card.width;
      slab.scale.set(
        T.MathUtils.lerp(0.77, goal.width, land),
        T.MathUtils.lerp(height, goal.height, land),
        1,
      );
      slab.position.set(
        goal.x * land,
        T.MathUtils.lerp(PACK_REST.y + (peel ? 0.08 : snap ? 0.24 : 0.35) * tilt, goal.y, land),
        -0.08 * (1 - land),
      );
      slab.rotation.set(
        -0.08 * tilt,
        side * tilt * force * (snap ? 0.25 : peel ? -0.13 : 0.17),
        side * (snap ? 0.065 : 0.018) * tilt * force,
      );
      uniforms.sweep.value = 2.3 - 1.9 * flight - 1.1 * land;
      uniforms.strength.value = force * (1 - land) * (kind === "glide" ? 1 : 0.45);
    }
    renderer.render(scene, camera);
  }
  return {
    renderPose,
    resize,
    dispose() {
      scene.traverse((node) => {
        if (node instanceof T.Mesh) node.geometry.dispose();
      });
      for (const item of [foil, glass, front.material, shine.material, print, art, renderer]) item.dispose();
      renderer.forceContextLoss();
    },
  };
}
