/** Power that falls to a pole as an eye takes it, 0 to 1: a storm brings a thousand times what a calm wind does (set). */
fn bright(power: f32) -> f32 { return clamp(log2(1.0 + power / 0.03) / 7.2, 0.0, 1.0); }
