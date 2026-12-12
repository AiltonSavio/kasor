import * as T from "three";
import type { OpeningStudy } from "@/components/rip3d/rip-scene";
import { visibleHeight } from "@/lib/rip3d/handover";
import { POUCH } from "@/lib/rip3d/pouch";
import { ease, type Opening, type Pose, pose } from "./choreography";
import { trails } from "./trails";

// Keep the centre column on both halves so they can peel apart without stretching the print.
function petal(source: T.Mesh, side: number, face: number) {
  const g = source.geometry.clone();
  const uv = g.getAttribute("uv");
  const index = source.geometry.getIndex();
  if (!index || !source.parent) throw new Error("Bloom requires a mounted indexed pouch");
  const triangles: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    if ((uv.getX(a) + uv.getX(b) + uv.getX(c) - 1.5) * side * face > 0) triangles.push(a, b, c);
  }
  g.setIndex(triangles);
  const mesh = new T.Mesh(g, source.material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  source.parent.add(mesh);
  return { mesh, side };
}

// The moving edge of the spiral consumes the actual two foil surfaces, including the print.
function spiralCut(mesh: T.Mesh) {
  const material = mesh.material as T.MeshStandardMaterial;
  const compile = material.onBeforeCompile;
  const cut = { value: 0 };
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.cut = cut;
    shader.fragmentShader =
      "uniform float cut;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
     float edge=1.06-vMapUv.y-1.23*cut+0.105*sin(vMapUv.x*4.5+cut*10.);
     if(edge<0.)discard;
     outgoingLight+=vec3(1.7,1.35,.72)*smoothstep(0.,.08,cut)*exp(-edge*45.);
     #include <opaque_fragment>`,
      );
  };
  return cut;
}

function foil(mode: Opening, source: T.Mesh, face: number) {
  const halves = mode === "bloom" ? [petal(source, -1, face), petal(source, 1, face)] : [];
  const cut = mode === "helix" ? spiralCut(source) : null;
  const base = source.geometry.getAttribute("position");
  const uv = source.geometry.getAttribute("uv");
  const intact = [{ mesh: source, side: 0 }];
  return (s: Pose, travel: number) => {
    if (cut) cut.value = s.open;
    const split = halves.length > 0 && s.age >= 0;
    source.visible = !split;
    for (const part of halves) part.mesh.visible = split;
    // The scene writes a fresh pouch grid each frame, including the deformation under the finger.
    const active = split ? halves : intact;
    const torque = s.side * (0.6 * Math.sin(s.wind * Math.PI) + 1.2 * Math.sin(s.open * Math.PI));
    for (const { mesh, side } of active) {
      const g = mesh.geometry;
      const pos = g.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        const v = uv.getY(i) / POUCH.tearV;
        const x = base.getX(i),
          y = base.getY(i),
          z = base.getZ(i);
        if (mode === "bloom") {
          const delay = (1 - v) * 150;
          const fold = ease(delay, delay + 385, s.age);
          const angle = side * fold * (2.6 - 2 * Math.abs(x));
          const hinge = side * 0.4;
          pos.setXYZ(
            i,
            hinge + (x - hinge) * Math.cos(angle) + side * (travel * s.release ** 2 + 0.08 * fold),
            y + 0.22 * fold - 0.54 * s.release ** 2,
            z * (1 + s.wind * 0.72) - (x - hinge) * Math.sin(angle),
          );
        } else if (mode === "sling") {
          const pressure = s.wind * (1 - s.open);
          const crease = Math.sin(33 * v + x * 4) * (1 - v) ** 2;
          pos.setXYZ(
            i,
            x * (1 + pressure * (v - 0.5) * 0.21),
            y * (1 - 0.24 * pressure),
            z + face * pressure * (0.16 * v ** 4 + 0.054 * crease),
          );
        } else {
          const angle = torque * (v - 0.52);
          pos.setXYZ(
            i,
            x * Math.cos(angle) + z * Math.sin(angle),
            y,
            z * Math.cos(angle) - x * Math.sin(angle),
          );
        }
      }
      pos.needsUpdate = true;
      g.computeVertexNormals();
    }
  };
}

export function direct(mode: Opening): OpeningStudy {
  return ({ scene, camera, pack, front, back, accent }) => {
    const print = foil(mode, front, 1);
    const reverse = foil(mode, back, -1);
    const illuminate = trails(mode, scene, pack, accent);
    return (ms, drag, side, seconds) => {
      const s = pose(mode, ms, drag, side);
      if (s.release === 1) pack.visible = false;
      else if (drag > 0) {
        const mix = (from: number, to: number) => T.MathUtils.lerp(from, to, ease(0, 0.85, drag));
        pack.position.set(mix(pack.position.x, s.x), mix(pack.position.y, s.y), mix(pack.position.z, s.z));
        pack.rotation.set(
          mix(pack.rotation.x, s.pitch),
          mix(pack.rotation.y, s.yaw),
          mix(pack.rotation.z, s.roll),
        );
        // Both foil halves must pass the edges before we hide them, even in landscape.
        const travel = Math.max(1.45, (visibleHeight() * camera.aspect) / 2);
        print(s, travel);
        reverse(s, travel);
      }
      illuminate(s, seconds);
      return s;
    };
  };
}
