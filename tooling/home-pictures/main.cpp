// Draws one picture: its name, pixels a metre, and the file it goes to, as PAM with straight alpha.
#include "wgsl.h"
#include <atomic>
#include <thread>
u32 array_length;
static thread_local float which, sunny;
#include "sets.h"

/** Light as the machine room's shader shows it, 0 to 1 in sRGB. */
static float3 shown(float3 light) {
  float3 o;
  for (int k = 0; k < 3; k++) {
    float l = 1.15f * light[k];
    l = w::clamp(l * (2.51f * l + .03f) / (l * (2.43f * l + .59f) + .14f), 0.f, 1.f);
    o[k] = l <= .0031308f ? 12.92f * l : 1.055f * powf(l, 1 / 2.4f) - .055f;
  }
  return o;
}
/** The palettes' middle, over which a picture looks as it was worked out; colder or warmer air tints it. */
static const float3 neutral = {.937f, .949f, .925f};
/** A colour as something to lay over the air that lets a share of the air through, premultiplied. */
static float4 over(float3 c, float share) {
  float through = share * w::min(1.f, w::min(c.x / neutral.x, w::min(c.y / neutral.y, c.z / neutral.z)));
  return mk4f(c - through * neutral, 1 - through);
}
template <class F> static float4 lit(F f) { float4 c = f; return c.w < 0 ? float4{0, 0, 0, 0} : over(shown(c.xyz), c.w); }

static float4 house(float2 p) {
  float4 cut = Floors::section(p);
  if (cut.w > 0) return mk4f(shown(cut.xyz * float3{.6f, .585f, .565f}), 1);
  if (p.y <= 0 || p.y >= 5.25f) return {0, 0, 0, 0};
  bool left = p.x > .25f && p.x < 4.5f, right = p.x > 6.5f && p.x < 10.75f, up = p.y > 2.75f;
  float3 eye = {5.5f, 2.6f, -22};
  if (left || right) {
    if (!up && p.y > 2.5f) return {0, 0, 0, 0};
    float floor = up ? 2.75f : 0;
    which = left ? (up ? 3 : 1) : up ? 4 : 2; sunny = right && !up;
    return lit(left ? Floors::room_view({4.5f - p.x, p.y - floor}, {4.5f - eye.x, eye.y - floor, eye.z})
                    : Floors::room_view({p.x - 6.5f, p.y - floor}, {eye.x - 6.5f, eye.y - floor, eye.z}));
  }
  if (p.x > 4.75f && p.x < 6.25f) { which = 5; sunny = 0; return lit(Stairs::room_view({p.x - 4.75f, p.y}, {.75f, eye.y, eye.z})); }
  return {0, 0, 0, 0};
}
static float4 lounge(float2 p) {
  float4 cut = Lounge::walls(p);
  if (cut.w > 0) return mk4f(shown(cut.xyz * float3{.6f, .585f, .565f}), 1);
  if (p.x <= 0 || p.x >= Lounge::WIDE || p.y <= 0 || p.y >= Lounge::HIGH) return {0, 0, 0, 0};
  which = 0; sunny = 1;
  return lit(Lounge::room_view(p, {2.9f, 1.22f, -12}));
}
static float4 seat(float2 p) { which = 6; sunny = 1; float4 c = Lounge::room_view(p + float2{2.9f, 0}, {2.9f, 1.22f, -12}); return c.w < 0 ? float4{0, 0, 0, 0} : mk4f(shown(c.xyz), 1); }
/** In slopes instead of metres. */
static float4 leaf(float2 p) { return mk4f(shown(Lounge::grounds(p.x, p.y, -2.6f / 22)), 1); }
static float4 frost(float2 p) { return mk4f(shown(Frost::grounds(p.x, p.y, -2.6f / 22)), 1); }

int main(int, char** v) {
  struct { const char* name; float left, right, low, high; float4 (*of)(float2); } all[] = {
    {"house", BOX_house, house}, {"lounge", BOX_lounge, lounge}, {"armchair", BOX_armchair, seat}, {"garden", BOX_garden, leaf}, {"garden-snow", BOX_garden, frost}};
  for (auto& it : all) if (!strcmp(it.name, v[1])) {
    float dense = atof(v[2]); int W = lroundf((it.right - it.left) * dense), H = lroundf((it.high - it.low) * dense);
    std::vector<unsigned char> px(4 * W * H); std::atomic<int> row{0}; std::vector<std::thread> crew;
    for (int k = 0; k < 6; k++) crew.emplace_back([&] { for (int y; (y = row++) < H;) for (int x = 0; x < W; x++) {
      float4 sum = {0, 0, 0, 0};
      for (int s = 0; s < 4; s++) sum += it.of({it.left + (x + (s % 2 ? .75f : .25f)) / dense, it.high - (y + (s / 2 ? .75f : .25f)) / dense});
      for (int c = 0; c < 4; c++) px[4 * (y * W + x) + c] = lroundf(255 * w::clamp(c == 3 ? sum.w / 4 : sum[c] / w::max(sum.w, 1e-4f), 0.f, 1.f));
    } });
    for (auto& t : crew) t.join();
    FILE* o = fopen(v[3], "wb"); fprintf(o, "P7\nWIDTH %d\nHEIGHT %d\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n", W, H); fwrite(px.data(), 1, px.size(), o); fclose(o);
    return 0;
  }
  return 1;
}
