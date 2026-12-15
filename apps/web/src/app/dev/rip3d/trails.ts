import * as T from "three";
import { TEAR_Y } from "@/lib/rip3d/pouch";
import { BURST_MS } from "@/lib/rip3d/timeline";
import { ease, type Opening, type Pose } from "./choreography";

const steps = 64;
const count = 72;
const additive = { transparent: true, depthWrite: false, blending: T.AdditiveBlending };
const project = "gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);";

function stroke(color: T.Color) {
  const power = { value: 0 };
  const g = new T.PlaneGeometry(1, 1, 1, steps);
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      ...additive,
      side: T.DoubleSide,
      uniforms: { power, tint: { value: color } },
      vertexShader: `varying vec2 v;void main(){v=uv;${project}}`,
      fragmentShader: `varying vec2 v;uniform float power;uniform vec3 tint;
   void main(){
     float tip=sin(v.y*3.14159);
     float d=abs(v.x-.5)*2./(.15+tip);
     float core=exp(-35.*d);
     float light=core+.42*exp(-6.*d)+.1*exp(-2.*d);
     gl_FragColor=vec4(mix(tint,vec3(1.),core),power*light*tip);
   }`,
    }),
  );
  mesh.frustumCulled = false;
  return { mesh, power };
}

// One pair of tapered light paths. The glints below sample these same paths.
function path(mode: Opening, s: Pose, sign: number, t: number, time: number, out: T.Vector3) {
  const wave = Math.sin(t * Math.PI);
  const pulse = Math.sin(time * 3 + t * 5);
  if (mode === "bloom") {
    const angle = t * 3.7 - 1.92 + 0.22 * pulse + s.open * 0.35;
    const radius = 0.51 + 0.05 * s.wind + 0.42 * s.release;
    out.set(sign * radius * Math.cos(angle), 0.97 * Math.sin(angle), 0.36 * Math.sin(angle * 2) + 0.12);
  } else if (mode === "sling") {
    out.set(
      sign * (0.35 + 0.24 * wave + 0.055 * pulse) - s.side * 0.22 * (t - 0.5),
      1.9 * t - 0.96 + 0.57 * s.open,
      0.32 * Math.cos(t * 5 + time),
    );
  } else {
    const angle = time * 3.6 + s.side * t * 6 + sign * Math.PI * 0.5;
    out.set(0.64 * Math.cos(angle), 1.35 * (t - 0.5) + 0.57 * s.wind - 1.25 * s.open, 0.66 * Math.sin(angle));
  }
  return out;
}

export function trails(mode: Opening, scene: T.Scene, pack: T.Group, accent: T.Color) {
  const tint = accent.clone().lerp(new T.Color(0xffeed3), 0.42);
  const gold = new T.Color(0xffce88);
  const lines = [stroke(tint), stroke(gold)];
  const height = { value: 844 };
  const g = new T.BufferGeometry();
  const points = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const intensity = new T.BufferAttribute(new Float32Array(count), 1);
  g.setAttribute("position", points);
  g.setAttribute("intensity", intensity);
  const stars = new T.Points(
    g,
    new T.ShaderMaterial({
      ...additive,
      uniforms: { height, tint: { value: tint } },
      vertexShader: `attribute float intensity;uniform float height;varying float v;
    void main(){${project}v=intensity;gl_PointSize=height*(.025+.13*v)/gl_Position.w;}`,
      fragmentShader: `varying float v;uniform vec3 tint;
    void main(){
     vec2 p=abs(gl_PointCoord*2.-1.);
     float rays=exp(-min(p.x,p.y)*32.)*pow(max(0.,1.-max(p.x,p.y)),3.);
     float glow=exp(-length(p)*6.);
     gl_FragColor=vec4(mix(tint,vec3(1.,.95,.82),v*.8),v*(rays+1.5*glow));
    }`,
    }),
  );
  stars.frustumCulled = false;
  stars.onBeforeRender = (renderer) => {
    height.value = renderer.domElement.height;
  };
  scene.add(stars, ...lines.map((l) => l.mesh));
  const point = new T.Vector3(),
    next = new T.Vector3(),
    seam = new T.Vector3();
  return (s: Pose, time: number) => {
    stars.visible = s.effects > 0;
    for (const line of lines) line.mesh.visible = stars.visible;
    if (!stars.visible) return;
    pack.updateMatrix();
    const spread = ease(0, 550, s.age + BURST_MS);
    const flare = Math.exp(-((s.age / 195) ** 2));
    const trace = (sign: number, t: number, out: T.Vector3) => {
      path(mode, s, sign, t, time, out);
      out.x += s.x * (1 - s.open);
      out.y += s.y * (1 - s.open);
      out.z += s.z * (1 - s.open);
      seam.set(s.side * (s.drag * t - 0.5) * 0.77, TEAR_Y, 0.1).applyMatrix4(pack.matrix);
      return out.lerp(seam, 1 - spread);
    };
    for (const [i, line] of lines.entries()) {
      const sign = i === 0 ? -1 : 1;
      const pos = line.mesh.geometry.getAttribute("position");
      line.power.value = s.effects * (1.16 + 0.46 * s.wind + 1.14 * flare) * (1 - ease(0.22, 1, s.release));
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
        trace(sign, t, point);
        trace(sign, t + 0.001, next).sub(point);
        const width = (0.058 + 0.075 * flare) / Math.max(0.00001, Math.hypot(next.x, next.y));
        pos.setXYZ(2 * j, point.x - next.y * width, point.y + next.x * width, point.z);
        pos.setXYZ(2 * j + 1, point.x + next.y * width, point.y - next.x * width, point.z);
      }
      pos.needsUpdate = true;
    }
    for (let i = 0; i < count; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      const u = (i * 0.618 + time * (0.19 + (i % 7) * 0.022)) % 1;
      const size = Math.sin(u * Math.PI) ** 2;
      const scatter = 0.03 + 0.13 * spread + 0.38 * s.release;
      trace(sign, u, point);
      points.setXYZ(
        i,
        point.x + scatter * Math.sin(i * 7),
        point.y + scatter * Math.cos(i * 17) + s.release * 0.34,
        point.z + 0.16 * Math.sin(i * 3),
      );
      intensity.setX(i, s.effects * size * (i % 7 === 0 ? 1.3 : 0.52) * (0.62 + flare + 0.33 * spread));
    }
    points.needsUpdate = true;
    intensity.needsUpdate = true;
  };
}
