import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { SceneStudy } from "@/components/rip3d/rip-scene";
import { PACK_REST } from "@/lib/rip3d/stage";
import { BURST_MS } from "@/lib/rip3d/timeline";
import reverse from "./kingfisher.webp";
import river from "./river.webp";
import { type Edition, ramp, shot } from "./shots";

const metal = { mint: 0xe2bd72, tide: 0x89eaff, eclipse: 0xffa852 };
const tau = Math.PI * 2;
type Parts = Parameters<SceneStudy>[0];

function texture(src: string) {
  const map = new T.TextureLoader().load(src);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// The print stops inside both pressed seams. The foil underneath reflects
// the studio, while the ink and gold leaf have separate specular responses.
function printedFoil(mode: Edition, map: T.Texture, envMap: T.Texture, slab = false) {
  const material = new T.MeshStandardMaterial({
    map,
    envMap,
    envMapIntensity: 0.35,
    metalness: 0.54,
    roughness: 0.32,
    side: slab ? T.FrontSide : T.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.leaf = { value: new T.Color(metal[mode]) };
    shader.fragmentShader =
      "uniform vec3 leaf;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
 vec2 inkUv=vMapUv;
 float sealed=0.;
 ${
   slab
     ? ""
     : `
 inkUv=(inkUv-vec2(.024,.063))/vec2(.952,.837);
 sealed=step(.5,max(abs(inkUv.x-.5),abs(inkUv.y-.5)));
 `
 }
 vec3 printColor=texture2D(map,clamp(inkUv,0.,1.)).rgb;
 float gold=smoothstep(.15,.6,printColor.r)*smoothstep(.05,.45,printColor.r-printColor.b);
 vec3 paper=${mode === "tide" ? "printColor.bgr*vec3(.48,1.2,1.45)" : mode === "eclipse" ? "mix(vec3(.075,.034,.025)*printColor.g+printColor*.18,printColor,smoothstep(.45,.8,printColor.g)*.66)" : "printColor"};
 vec3 pigment=mix(paper,leaf*(.43+printColor.g),gold);
 float crimp=sin(520.*vMapUv.y);
 float ribs=smoothstep(.25,.85,crimp);
 float sealLight=.22+.45*ribs+.22*sin(90.*vMapUv.y);
 diffuseColor.rgb=mix(pigment,leaf*sealLight,sealed);
 `,
        )
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor=mix(.46,.24,max(sealed,gold));")
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor=mix(.24,.78,max(sealed,gold));")
        .replace(
          "#include <opaque_fragment>",
          `
 vec3 r=reflect(-normalize(vViewPosition),normal);
 float wrinkles=sin(45.*inkUv.y+21.*inkUv.x)*exp(-min(vMapUv.x,1.-vMapUv.x)*15.);
 r.xy+=vec2(.29*wrinkles,.26*crimp*sealed);
 float softbox=exp(-pow(abs(r.x+.32*r.y-.29)*6.,2.));
 float edge=exp(-pow(abs(r.x+.32*r.y+.32)*17.,2.));
 float striae=.65+.35*cos(inkUv.x*540.);
 outgoingLight=outgoingLight*.48+pigment*(1.-sealed)*(.29+.48*gold)+(.53*softbox+.55*edge)*mix(vec3(.16),leaf,clamp(gold+sealed,0.,1.))*mix(1.,striae,sealed);
 outgoingLight*=1.-.55*sealed*(1.-ribs);
 outgoingLight=outgoingLight/(1.+outgoingLight*.5);
 #include <opaque_fragment>`,
        );
  };
  return material;
}

function sleeve(parts: Parts, mode: Edition) {
  const { front, back, strip, environment } = parts;
  const print = texture(river.src);
  const foil = printedFoil(mode, print, environment);
  // Keep the original swipe mesh as the hit surface and use its actual
  // per-frame position buffer, including finger pressure and seam release.
  const skins = [front, back, strip].map((source, index) => {
    const surface = index === 2 ? foil.clone() : foil;
    surface.onBeforeCompile = foil.onBeforeCompile;
    if (index === 2) surface.transparent = true;
    const geom = source.geometry.clone();
    const mesh = new T.Mesh(geom, surface);
    mesh.frustumCulled = false;
    source.add(mesh);
    const old = source.material as T.MeshStandardMaterial;
    old.visible = false;
    return {
      source,
      mesh,
      old,
      uv: geom.getAttribute("uv"),
      vertices: geom.getAttribute("position"),
      base: source.geometry.getAttribute("position"),
    };
  });
  return (exit: number, retreat: number) => {
    for (const { source, mesh, old, vertices, uv, base } of skins) {
      if (source !== strip) source.visible = exit < 1;
      if (!source.visible) continue;
      const side = source === back ? -1 : 1;
      const band = source === strip;
      if (band) mesh.material.opacity = old.opacity;
      for (let i = 0; i < vertices.count; i++) {
        const u = uv.getX(i),
          v = uv.getY(i);
        const edge = Math.min(u, 1 - u);
        const end = Math.min(v, 1 - v);
        const seam = 1 - ramp(0.052, 0.075, end);
        const corrugation = seam * (0.005 + 0.004 * Math.cos(384 * v));
        const fold =
          0.024 * Math.exp(-edge * 12) * Math.sin(49 * v + u * 17) +
          0.024 * Math.exp(-Math.abs(end - 0.09) * 15) * Math.sin(37 * u + 23 * v);
        const mouth = band ? 0 : ramp(0.72, 0.935, v) * Math.sin(Math.PI * u) * retreat;
        const teeth = end < 0.001 ? (i % 2 === 0 ? 0.009 : -0.009) * (v > 0.5 ? 1 : -1) : 0;
        vertices.setXYZ(
          i,
          base.getX(i) *
            0.83 *
            (1 -
              (band
                ? 0
                : 0.048 * Math.sin(Math.PI * v) ** 0.45 + 0.01 * Math.cos(38 * v) * Math.sin(Math.PI * v))),
          base.getY(i) + teeth - mouth * 0.055 + (band ? 0 : fold * 0.26),
          base.getZ(i) * 1.12 + side * (corrugation + fold + mouth * 0.16),
        );
      }
      vertices.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  };
}

// A machined bezel, caustic wave fronts or a solar disc occupy the same
// physical space behind the subject. Each has its own release choreography.
function stageSet({ scene, environment }: Parts, mode: Edition) {
  const rig = new T.Group();
  scene.add(rig);
  const trim = new T.MeshStandardMaterial({
    color: metal[mode],
    metalness: 0.9,
    roughness: 0.21,
    envMap: environment,
    envMapIntensity: 0.41,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const luminous = new T.MeshBasicMaterial({
    color: metal[mode],
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const rings = Array.from({ length: mode === "tide" ? 6 : 3 }, (_, i) => {
    const ring = new T.Mesh(
      new T.TorusGeometry(1, i === 0 ? 0.012 : 0.004, 8, 128),
      i === 1 ? luminous : trim,
    );
    rig.add(ring);
    return ring;
  });
  const ticks = new T.InstancedMesh(new T.BoxGeometry(0.011, 0.065, 0.022), trim, 96);
  const matrix = new T.Matrix4();
  for (let i = 0; i < 96; i++) {
    const a = (tau * i) / 96;
    ticks.setMatrixAt(
      i,
      matrix
        .makeRotationZ(a)
        .scale(new T.Vector3(1, i % 8 === 0 ? 2.3 : 1, 1))
        .setPosition(-Math.sin(a) * 1.06, Math.cos(a) * 1.06, 0),
    );
  }
  ticks.visible = mode === "mint";
  rig.add(ticks);
  const disc = new T.Mesh(new T.CircleGeometry(0.99, 128), new T.MeshBasicMaterial({ color: 0x090608 }));
  disc.visible = mode === "eclipse";
  rig.add(disc);
  const key = new T.PointLight(metal[mode], 2, 5);
  scene.add(key);
  return (s: ReturnType<typeof shot>, time: number) => {
    const { arrive, retreat, stage, detail } = s;
    const flare = Math.sin(Math.PI * arrive);
    rig.visible = stage > 0.001;
    key.intensity = stage * (0.65 + 1.8 * flare);
    key.position.set(Math.sin(time * 0.86) * 1.1, 0.85 - 0.8 * arrive, 1.3);
    rig.position.set(0, -0.32 * arrive, -1.45);
    rig.scale.setScalar(1.02 - 0.26 * retreat + 0.3 * arrive + 0.14 * flare + (1 - stage) * 1.3);
    trim.opacity = stage * (0.18 + 0.32 * retreat + 0.28 * flare);
    luminous.opacity = stage * (0.16 + 0.19 * retreat + 0.33 * flare);
    disc.material.transparent = true;
    disc.material.opacity = stage;
    if (mode === "mint") {
      ticks.rotation.z = -retreat * 1.78 + arrive * 3.14 + detail * 0.32;
      rig.rotation.y = 0.36 * Math.sin(retreat * Math.PI) + 0.14 * Math.sin(detail * 2);
    } else if (mode === "eclipse") {
      disc.position.set(0.13 * (1 - retreat) - 0.15 * flare, 0.06, 0.045);
      rig.rotation.y = 0.72 * (1 - retreat) + 0.21 * Math.sin(detail * Math.PI);
      rig.rotation.z = 0.4 * time;
    } else {
      rig.rotation.x = 1.23 - 0.43 * retreat + 0.24 * Math.sin(arrive * Math.PI);
      rig.position.y = -1.14 + 0.32 * arrive + 0.61 * flare;
      rig.position.z = -3.9;
    }
    rings.forEach((r, i) => {
      if (mode === "tide") {
        const wave = (time * 0.15 + i / 6) % 1;
        r.visible = wave > 0.02 && wave < 0.98;
        r.scale.setScalar(0.46 + wave * 1.8 + flare * 0.25);
        r.position.z = 0.12 * Math.sin(wave * tau) + 0.45 * wave;
        r.rotation.y = (i % 2 ? 1 : -1) * 0.12 * Math.sin(time + i);
      } else {
        r.scale.setScalar(1 + i * 0.105 + (i === 2 ? 0.55 * flare : 0));
        r.position.z = -0.085 * i;
        r.rotation.x = i === 2 ? Math.PI * (retreat + arrive) : 0;
      }
    });
  };
}

export function direct(mode: Edition): SceneStudy {
  return (parts) => {
    const { pack, card, scene, environment } = parts;
    const sleevePose = sleeve(parts, mode);
    const lightStage = stageSet(parts, mode);
    const back = printedFoil(mode, texture(reverse.src), environment, true);
    const rim = new T.DirectionalLight(metal[mode], 1.75);
    scene.add(rim);
    let fitted = false;
    const core = new T.Mesh(
      new RoundedBoxGeometry(0.996, 1.44, 0.056, 3, 0.022),
      new T.MeshStandardMaterial({
        color: 0x879ba2,
        metalness: 0.76,
        roughness: 0.19,
        envMap: environment,
        envMapIntensity: 1.1,
      }),
    );
    card.add(core);
    const resting = new T.Vector3();
    const rotation = new T.Quaternion();
    let held = false;
    let glass: T.MeshStandardMaterial | undefined;
    let sheen: T.ShaderMaterial | undefined;

    // Keep the reverse texture attached for disposal even when Skip happens
    // before the fixture delivers the Card.
    const holder = new T.Mesh(new T.BufferGeometry(), back);
    holder.visible = false;
    scene.add(holder);
    return (ms, clock, time) => {
      const s = shot(mode, ms, clock);
      const { retreat, exit, arrive, stage } = s;
      const mint = mode === "mint",
        tide = mode === "tide";
      const rock = Math.sin(Math.PI * retreat);
      const fall = tide ? exit : exit * exit;
      lightStage(s, time);
      rim.position.set(3 * Math.sin(time * 0.85), 1, 2);
      parts.motes.visible = parts.fragments.visible = parts.impact.visible = false;
      parts.backdrop.visible = false;
      pack.visible = exit < 1;
      if (pack.visible) {
        sleevePose(exit, retreat);
        if (clock.phase !== "idle") {
          if (!held) {
            resting.copy(pack.position);
            rotation.copy(pack.quaternion);
            held = true;
          }
          pack.position.set(
            (tide ? -0.26 : mint ? 0 : 0.18) * rock + (tide ? -0.66 : 0) * exit,
            PACK_REST.y - 0.17 * retreat - 3.55 * fall,
            (mint ? 0.32 : tide ? 0.18 : -1.18) * retreat + 0.18 * rock + 0.1,
          );
          pack.rotation.set(
            0.12 * rock - 0.23 * exit,
            (mint ? 0.37 : tide ? -0.65 : 1.05) * rock,
            (tide ? -0.29 : mint ? 0.04 : 0.16) * rock + (tide ? -0.83 : mint ? 0.09 : 0.5) * exit,
          );
          const follow = 1 - ramp(0, 420, ms);
          pack.position.lerp(resting, follow);
          pack.quaternion.slerp(rotation, follow);
        }
      }
      if (!card.visible) return;
      if (!fitted) {
        const plate = card.children.find(
          (o) => o instanceof T.Mesh && o.material instanceof T.MeshBasicMaterial && o.position.z < 0,
        );
        for (const child of card.children) {
          if (!(child instanceof T.Mesh)) continue;
          if (child !== core && child.material instanceof T.MeshStandardMaterial) glass = child.material;
          if (child.material instanceof T.ShaderMaterial) sheen = child.material;
        }
        if (plate instanceof T.Mesh) {
          plate.geometry.computeBoundingBox();
          const bounds = plate.geometry.boundingBox;
          if (bounds) core.scale.y = (bounds.max.y - bounds.min.y) / 1.45;
          plate.material.map?.dispose();
          plate.material.dispose();
          plate.material = back;
          fitted = true;
        }
      }
      core.visible = clock.phase !== "done" && stage > 0.01;
      if (clock.phase === "done") return;
      if (glass) {
        glass.opacity *= 0.08 + 0.58 * Math.abs(Math.sin(card.rotation.y)) ** 4;
        glass.envMapIntensity *= 0.38;
      }
      if (sheen?.uniforms.strength) sheen.uniforms.strength.value *= 0.28;
      parts.glow.visible = false;
      parts.edge.intensity = 0.8 * stage;
      // Keep the market band off the artwork during the three facts. It
      // returns to the crown as the card turns into the live Reveal.
      if (clock.phase !== "flip" || clock.t < 0.48) parts.ribbon.visible = false;
      const extracting = ms - BURST_MS;
      const emerging = ramp(mint ? 480 : tide ? 530 : 450, mint ? 1060 : tide ? 1260 : 990, extracting);
      if (clock.phase !== "flip") {
        card.position.set(
          s.x,
          s.y - 0.055 * (1 - arrive),
          s.z * emerging - (mint ? 0.16 : tide ? 0.26 : 1.65) * (1 - emerging),
        );
        card.scale.setScalar(s.width);
        card.rotation.set(s.pitch * emerging, Math.PI + s.yaw * emerging, s.roll);
      } else {
        // The live flip owns the exact final projection and dimensions.
        const blend = 1 - ramp(0, 0.36, clock.t);
        card.position.y += 0.06 * blend;
        card.scale.multiplyScalar(1 + 0.033 * blend);
        card.position.z -= 0.2 * blend;
        card.rotation.y += s.yaw * blend;
      }
    };
  };
}
