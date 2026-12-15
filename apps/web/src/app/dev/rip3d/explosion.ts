import * as T from "three";
import type { FoilBurst } from "@/components/rip3d/foil-burst";
import { PACK_REST } from "@/lib/rip3d/stage";
import { BURST_MS } from "@/lib/rip3d/timeline";
import { ease, type Opening, type Pose, pose } from "./choreography";

// The hot centre lasts just a few frames. The rays run out ahead of the torn print.
function flare(accent: T.Color) {
  const age = { value: 0 };
  const flash = new T.Mesh(
    new T.PlaneGeometry(4.8, 4.8),
    new T.ShaderMaterial({
      uniforms: { age, tint: { value: accent.clone().lerp(new T.Color(0xffecc3), 0.56) } },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `varying vec2 p;
   void main(){
     p=position.xy;
     gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
      fragmentShader: `varying vec2 p;
   uniform float age;
   uniform vec3 tint;
   void main(){
     float r=length(p);
     float a=atan(p.y,p.x);
     float t=age/420.;
     float reach=0.22+1.86*(1.-pow(1.-t,3.));
     float core=exp(-r*r*4.4)*exp(-t*12.);
     float spoke=pow(max(0.,sin(a*23.+2.4*sin(7.*a)+sin(a*13.))),18.);
     float spark=pow(max(0.,sin(a*41.+sin(a*17.))),65.);
     float tail=exp(-abs(r-reach*(.64+.22*sin(11.*a)))*4.);
     float rays=(spoke+.62*spark)*tail;
     float wave=exp(-abs(r-reach)*8.)*(.19+.11*sin(9.*a));
     float light=1.48*core+(1.32*rays+wave)*(1.-smoothstep(.12,1.,t));
     gl_FragColor=vec4(mix(tint,vec3(1.),min(1.,core+rays)),light);
   }`,
    }),
  );
  // Composite the first pulse over the glass too, so the tearing seams radiate from one point.
  flash.renderOrder = 5;
  flash.visible = false;
  return { flash, age };
}

export function explosion(mode: Opening, scene: T.Scene, fragments: FoilBurst, accent: T.Color) {
  const { flash, age } = flare(accent);
  const foil = fragments.group;
  scene.add(foil, flash);
  // Bloom keeps the outer quarters as two curling sheets. Sample only the missing print.
  if (mode === "bloom") {
    const mapped = new Set<T.BufferGeometry>();
    foil.traverse((part) => {
      if (!(part instanceof T.Mesh) || mapped.has(part.geometry)) return;
      mapped.add(part.geometry);
      const uv = part.geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setX(i, 0.25 + 0.5 * uv.getX(i));
    });
  }
  const origins = [pose(mode, BURST_MS, 1, -1), pose(mode, BURST_MS, 1, 1)] as const;
  return (s: Pose) => {
    const ms = s.age;
    flash.visible = ms >= 0 && ms < 420;
    foil.visible = ms >= 0 && ms < 690;
    if (!foil.visible) return;
    const start = s.side < 0 ? origins[0] : origins[1];
    // Keep the impulse at the point of rupture, even as the Card and trails move away.
    foil.position.set(start.x, start.y, start.z);
    flash.position.copy(foil.position);
    flash.position.z += 0.48 - 1.65 * ease(20, 120, ms);
    age.value = ms;
    const impulse = 1 - Math.exp(-ms / 175);
    foil.rotation.set(start.pitch, start.yaw, start.roll + (mode === "helix" ? s.side * impulse * 1.8 : 0));
    foil.scale
      .set(mode === "bloom" ? 0.5 + impulse * 0.53 : 1, mode === "sling" ? 0.76 : 1, 1)
      .multiplyScalar(PACK_REST.scale);
    fragments.update({
      started: true,
      progress: 0.4 * impulse + (0.26 * ms) / 690,
      opacity: 1 - ease(275, 690, ms),
      light: 0,
    });
  };
}
