// A house of the town, for its picture and for the hail that hits it. The kinds' numbers come from model/rain-storm.ts.
struct House {
  // North and east of the town's middle in km, then width and height of its front, each unit HOUSE_UNIT km as if on the land.
  place: vec4f,
  // What it is, its own chance, colours of its walls and its roof.
  look: vec4f,
}
// How far a house is shut, 0 to 1. Each has its own moment, the last as all the town has taken cover.
fn house_shut(house: House, cover: f32) -> f32 {
  return smoothstep(house.look.y * 0.7, house.look.y * 0.7 + 0.3, cover);
}
