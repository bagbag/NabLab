// Concatenate after the accepted geometry-orbital/orbital.wgsl verbatim.
// Binding-free caller contract, 80-byte records packed by complex-plan.ts.
struct ComplexTerm {
  kind: u32, n: i32, l: i32, m: i32,
  coefficient: vec2<f32>, angularFrequency: f32, wavenumber: f32,
  origin: vec4<f32>, dx: vec4<f32>, dy: vec4<f32>,
}

// Caller supplies atomic time explicitly. No scene-second conversion is implied.
fn cx_term(term: ComplexTerm, world: vec2<f32>, timeAtomic: f32, sceneSeconds: f32) -> vec2<f32> {
  let p = term.origin.xyz + term.dx.xyz * world.x + term.dy.xyz * world.y;
  if (term.kind == 0u) {
    return ho_multiply(term.coefficient, ho_multiply(ho_amplitude(p, term.n, term.l, term.m), ho_phase(-ho_energy(term.n)*timeAtomic)));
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
