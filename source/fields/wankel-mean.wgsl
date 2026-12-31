// What the Wankel's chambers show when single strokes are too fast to be seen. Every place of the housing sees the same
// stroke each time a chamber passes it, so it shows the mean of what the run's cycle has there: over the shaft's turn,
// whichever chamber is at it then. Worked out here once for each new cycle, over the housing, and read by
// fields/wankel-flame.wgsl. Of each cell: the shares of the turn that it is warm, on fire and fresh (by the gas's
// density), and that a chamber is there at all.
@group(0) @binding(0) var<storage, read_write> field: array<vec2f>;
/** Angles of the turn that the mean is taken over. */
const TURN = 96u;
@compute @workgroup_size(8, 8) fn mean_gas(@builtin(global_invocation_id) cell: vec3u) {
  var p = ((vec2f(cell.xy) + 0.5) / f32(WK_MAP) - 0.5) * WK_MAP_WIDE;
  // Cells just outside the bore hold what is at its wall: the picture is cut there for each pixel, not cell by cell.
  let out = length(p) / (wk_reach(p) - 0.004);
  if (out > 1.0) { p /= out; }
  var sum = vec4f(0.0);
  if (out < 1.1) {
    for (var i = 0u; i < TURN; i++) {
      let a = (f32(i) + 0.5) * 6.2831853 / f32(TURN);
      let at = wk_chamber(p, a);
      if (wk_rotor(p, a) < 0.004) { continue; }
      // Where in its cycle that chamber then is; the table has 36 angles of it.
      let where_ = fract((a / 6.2831853 + at.x) / 3.0) * 36.0;
      let low = u32(where_) % 36u;
      let next = (low + 1u) % 36u;
      let gas = mix(field[11u + 3u * low], field[11u + 3u * next], fract(where_));
      let share = mix(field[12u + 3u * low], field[12u + 3u * next], fract(where_)).y;
      var fire = 0.0;
      // Between the two angles of the table, so that a front has no steps.
      for (var n = 0u; n < 2u; n++) {
        let span = field[10u + 3u * select(low, next, n == 1u)];
        let in_ = span.y > span.x && span.y < 0.999 && at.y >= span.x && at.y <= span.y;
        fire += f32(in_) * select(1.0 - fract(where_), fract(where_), n == 1u);
      }
      sum += vec4f(max(fire, share) * smoothstep(900.0, 2400.0, gas.x), fire, min(gas.y, 12.0) * (1.0 - share), 1.0);
    }
  }
  let i = WK_MAP_AT + 2u * (cell.y * WK_MAP + cell.x);
  field[i] = sum.xy / f32(TURN);
  field[i + 1u] = sum.zw / f32(TURN);
}
