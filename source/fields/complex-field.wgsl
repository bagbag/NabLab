// Concatenate after the accepted geometry-orbital/orbital.wgsl and emitter.wgsl verbatim.
// Binding-free caller contract, 80-byte records packed by complex-plan.ts.
struct ComplexTerm {
  kind: u32, n: i32, l: i32, m: i32,
  coefficient: vec2<f32>, angularFrequency: f32, wavenumber: f32,
  origin: vec4<f32>, dx: vec4<f32>, dy: vec4<f32>,
}

// An emitter record (kind 3, packed by complex-plan.ts) as emitter.wgsl's Emitter.
fn cx_emitter(term: ComplexTerm) -> Emitter {
  return Emitter(u32(term.n), term.coefficient, term.angularFrequency, term.wavenumber, term.origin.w, term.dx.w, term.dy.w, term.dx.z, vec3<f32>(bitcast<f32>(term.m), term.origin.z, term.dy.z));
}

// ho_amplitude with the host's normalization*scale^l (prefactor) and 2/n (scale), for a host-validated (n,l,m);
// orbital.wgsl stays the accepted verbatim source.
fn cx_orbitalAmplitude(p: vec3<f32>, n: i32, l: i32, m: i32, prefactor: f32, scale: f32) -> vec2<f32> {
  let radius = length(p);
  let radial = prefactor*exp(-radius/f32(n))*ho_laguerre(n-l-1,2*l+1,scale*radius);
  return radial*ho_solidHarmonic(p,l,m);
}

// An orbital record (kind 0, packed by complex-plan.ts) holds coefficient*e^(-iEt) already, so timeAtomic is unused
// for it. Caller supplies atomic time explicitly. No scene-second conversion is implied. An emitter reads sceneSeconds as
// time since its start and timeAtomic as that time wrapped by its carrier period (emitterClocks).
fn cx_term(term: ComplexTerm, world: vec2<f32>, timeAtomic: f32, sceneSeconds: f32) -> vec2<f32> {
  let p = term.origin.xyz + term.dx.xyz * world.x + term.dy.xyz * world.y;
  if (term.kind == 3u) {
    return emitter_field(cx_emitter(term), length(p.xy), sceneSeconds, timeAtomic, f32(term.l));
  }
  if (term.kind == 0u) {
    return ho_multiply(term.coefficient, cx_orbitalAmplitude(p, term.n, term.l, term.m, term.angularFrequency, term.wavenumber));
  }
  var distance = p.x;
  if (term.kind == 2u) { distance = length(p.xy); }
  // Same k*x-omega*t / k*r-omega*t phase as accepted plane/radial waves.
  // Full complex amplitude: not legacy 0.5+0.5*sin(phi), diagnostic or PDE state.
  return ho_multiply(term.coefficient, ho_phase(term.wavenumber*distance-term.angularFrequency*sceneSeconds));
}

struct ComplexObservation { value: f32, valid: u32, }
fn cx_density(psi: vec2<f32>) -> ComplexObservation {
  return ComplexObservation(ho_density(psi), 1u);
}
fn cx_signedAmplitude(psi: vec2<f32>, referencePhase: f32) -> ComplexObservation {
  return ComplexObservation(dot(psi, ho_phase(referencePhase)), 1u);
}
fn cx_phase(psi: vec2<f32>) -> ComplexObservation {
  if (all(psi == vec2<f32>(0.0))) { return ComplexObservation(0.0, 0u); }
  return ComplexObservation(atan2(psi.y, psi.x), 1u);
}

// Sum producer terms first (an orbital superposition is ONE producer).
// Coherent groups sum those outputs; incoherent groups sum their densities.
// These distinct accumulators prevent density projection before amplitude sum.
struct ComplexAccumulator { amplitude: vec2<f32>, density: f32, }
fn cx_accumulate(acc: ComplexAccumulator, producerAmplitude: vec2<f32>) -> ComplexAccumulator {
  return ComplexAccumulator(acc.amplitude + producerAmplitude, acc.density + ho_density(producerAmplitude));
}
