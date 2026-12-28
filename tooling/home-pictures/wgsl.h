#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <vector>
#include <string>
typedef uint32_t u32; typedef int32_t i32;
#define V(T,N) typedef T T##N __attribute__((ext_vector_type(N)));
V(float,2) V(float,3) V(float,4) V(int,2) V(int,3) V(int,4) typedef u32 uint2 __attribute__((ext_vector_type(2))); typedef u32 uint3 __attribute__((ext_vector_type(3))); typedef u32 uint4 __attribute__((ext_vector_type(4)));
#define IN static inline __attribute__((always_inline))
template <class T, int N> struct Arr { T v[N]; T& operator[](u32 k) { return v[k]; } const T& operator[](u32 k) const { return v[k]; } };
template <class T, class... A> IN Arr<T, sizeof...(A)> mkarr(A... a) { return {{T(a)...}}; }
template <class T, class... A> IN Arr<T, sizeof...(A) + 1> mkarr0(T t, A... a) { return {{t, a...}}; }
template <class R, class F> IN R bitc(F f) { static_assert(sizeof(R) == sizeof(F)); R r; memcpy(&r, &f, sizeof r); return r; }
#define MK(P,T,S) IN T##2 mk2##P(S a) { return T##2{(T##_)a, (T##_)a}; } IN T##3 mk3##P(S a) { return T##3{(T##_)a,(T##_)a,(T##_)a}; } IN T##4 mk4##P(S a) { return T##4{(T##_)a,(T##_)a,(T##_)a,(T##_)a}; }
typedef float float_; typedef int int_; typedef u32 uint_;
MK(f,float,float) MK(i,int,int) MK(u,uint,u32)
IN float2 mk2f(float a, float b) { return {a, b}; } IN float2 mk2f(int2 a) { return {(float)a.x, (float)a.y}; } IN float2 mk2f(uint2 a) { return {(float)a.x, (float)a.y}; } IN float2 mk2f(float2 a) { return a; }
IN int2 mk2i(int a, int b) { return {a, b}; } IN int2 mk2i(float2 a) { return {(int)a.x, (int)a.y}; } IN int2 mk2i(uint2 a) { return {(int)a.x, (int)a.y}; } IN int2 mk2i(int2 a) { return a; }
IN uint3 mk3u(uint2 a, u32 b) { return {a.x, a.y, b}; } IN uint2 mk2u(u32 a, u32 b) { return {a, b}; } IN uint2 mk2u(int2 a) { return {(u32)a.x, (u32)a.y}; }
IN float3 mk3f(float a, float b, float c) { return {a, b, c}; } IN float3 mk3f(float2 a, float b) { return {a.x, a.y, b}; } IN float3 mk3f(int3 a) { return {(float)a.x, (float)a.y, (float)a.z}; }
IN int3 mk3i(int a, int b, int c) { return {a, b, c}; } IN int3 mk3i(float3 a) { return {(int)a.x, (int)a.y, (int)a.z}; }
IN float4 mk4f(float a, float b, float c, float d) { return {a, b, c, d}; } IN float4 mk4f(float a, float2 b, float c) { return {a, b.x, b.y, c}; } IN float4 mk4f(float2 a, float b, float c) { return {a.x, a.y, b, c}; } IN float4 mk4f(float3 a, float b) { return {a.x, a.y, a.z, b}; }
IN float4 mk4f(float a, float3 b) { return {a, b.x, b.y, b.z}; }
IN uint4 mk4u(u32 a, u32 b, u32 c, u32 d) { return {a, b, c, d}; }
IN int4 mk4b(bool a, bool b, bool c, bool d) { return {-a, -b, -c, -d}; }
IN bool any(int2 a) { return a.x | a.y; } IN bool any(int3 a) { return a.x | a.y | a.z; } IN bool any(int4 a) { return a.x | a.y | a.z | a.w; }
IN bool all(int2 a) { return a.x & a.y; } IN bool all(int3 a) { return a.x & a.y & a.z; } IN bool all(int4 a) { return a.x & a.y & a.z & a.w; }
template <class T, class U> IN auto select(T a, U b, bool c) { return c ? b : a; }
IN float4 select(float4 a, float4 b, int4 c) { return c ? b : a; } IN float2 select(float2 a, float2 b, int2 c) { return c ? b : a; } IN int2 select(int2 a, int2 b, int2 c) { return c ? b : a; }
IN float dot(float2 a, float2 b) { return a.x * b.x + a.y * b.y; } IN float length(float2 a) { return sqrtf(dot(a, a)); } IN float distance(float2 a, float2 b) { return length(a - b); }
#define F1(n, e) IN float n(float x) { return e; } IN float2 n(float2 a) { return {n(a.x), n(a.y)}; } IN float3 n(float3 a) { return {n(a.x), n(a.y), n(a.z)}; } IN float4 n(float4 a) { return {n(a.x), n(a.y), n(a.z), n(a.w)}; }
#undef round
#undef floor
namespace w { F1(floor, ::floorf(x)) F1(round, ::nearbyintf(x)) F1(abs, ::fabsf(x)) F1(fract, x - ::floorf(x))
IN float sqrt(float x) { return ::sqrtf(x); } IN float cos(float x) { return ::cosf(x); } IN float sin(float x) { return ::sinf(x); } IN float exp(float x) { return ::expf(x); } IN float pow(float a, float b) { return ::powf(a, b); } IN float atan2(float a, float b) { return ::atan2f(a, b); }
IN int abs(int a) { return a < 0 ? -a : a; }
IN float max(float a, float b) { return a > b ? a : b; } IN float min(float a, float b) { return a < b ? a : b; } IN int max(int a, int b) { return a > b ? a : b; } IN int min(int a, int b) { return a < b ? a : b; } IN u32 max(u32 a, u32 b) { return a > b ? a : b; } IN u32 min(u32 a, u32 b) { return a < b ? a : b; } IN int max(int a, float b) = delete;
IN float2 max(float2 a, float2 b) { return a > b ? a : b; } IN float2 min(float2 a, float2 b) { return a < b ? a : b; } IN int2 max(int2 a, int2 b) { return a > b ? a : b; } IN int2 min(int2 a, int2 b) { return a < b ? a : b; } IN float4 max(float4 a, float4 b) { return a > b ? a : b; } IN float4 min(float4 a, float4 b) { return a < b ? a : b; }
}
IN float mix_(float a, float b, float t) { return a + (b - a) * t; } IN float2 mix_(float2 a, float2 b, float t) { return a + (b - a) * t; } IN float4 mix_(float4 a, float4 b, float t) { return a + (b - a) * t; }
template <class A, class B> IN A atomicAdd(A* p, B v) { A o = *p; *p += (A)v; return o; } template <class A, class B> IN A atomicMax(A* p, B v) { A o = *p; if ((A)v > o) *p = (A)v; return o; } template <class A, class B> IN A atomicExchange(A* p, B v) { A o = *p; *p = (A)v; return o; } template <class A, class B> IN void atomicStore(A* p, B v) { *p = (A)v; } template <class A> IN A atomicLoad(A* p) { return *p; } template <class A> IN A atomicOr(A* p, u32 v) { A o = *p; *p |= v; return o; }

IN float2 normalize(float2 a) { return a / length(a); }
IN float4 mk4f(float4 a) { return a; } IN float3 mk3f(float3 a) { return a; } IN int3 mk3i(int3 a) { return a; }
IN float3 select(float3 a, float3 b, int3 c) { return c ? b : a; }
IN float dot(float3 a, float3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; } IN float dot(float4 a, float4 b) { return a.x*b.x + a.y*b.y + a.z*b.z + a.w*b.w; }
IN float length(float3 a) { return sqrtf(dot(a, a)); } IN float length(float4 a) { return sqrtf(dot(a, a)); }
IN float3 normalize(float3 a) { return a / length(a); } IN float4 normalize(float4 a) { return a / length(a); }
IN float3 cross(float3 a, float3 b) { return {a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x}; }
IN float3 mix_(float3 a, float3 b, float3 t) { return a + (b - a) * t; } IN float3 mix_(float3 a, float3 b, float t) { return a + (b - a) * t; }
namespace w { IN float3 max(float3 a, float3 b) { return a > b ? a : b; } IN float3 min(float3 a, float3 b) { return a < b ? a : b; } IN int3 max(int3 a, int3 b) { return a > b ? a : b; } IN int3 min(int3 a, int3 b) { return a < b ? a : b; }
IN float sign(float x) { return x > 0 ? 1.f : x < 0 ? -1.f : 0.f; } IN float3 sign(float3 a) { return {sign(a.x), sign(a.y), sign(a.z)}; } IN float2 sign(float2 a) { return {sign(a.x), sign(a.y)}; }
template <class T> IN T clamp(T a, T b, T c) { return min(max(a, b), c); } }
IN float4 mk4f(float2 a, float2 b) { return {a.x, a.y, b.x, b.y}; }
struct Mat3 { float3 c[3]; float3& operator[](u32 k) { return c[k]; } const float3& operator[](u32 k) const { return c[k]; } };
IN Mat3 mkmat(float3 a, float3 b, float3 c) { return {{a, b, c}}; }
IN float3 operator*(const Mat3& m, float3 v) { return m.c[0]*v.x + m.c[1]*v.y + m.c[2]*v.z; } IN float3 operator*(float3 v, const Mat3& m) { return {dot(v, m.c[0]), dot(v, m.c[1]), dot(v, m.c[2])}; }
IN Mat3 operator*(const Mat3& a, const Mat3& b) { return {{a*b.c[0], a*b.c[1], a*b.c[2]}}; }
IN Mat3 transpose(const Mat3& m) { return {{{m.c[0].x, m.c[1].x, m.c[2].x}, {m.c[0].y, m.c[1].y, m.c[2].y}, {m.c[0].z, m.c[1].z, m.c[2].z}}}; }

IN float smoothstep(float a, float b, float x) { float t = w::clamp((x - a) / (b - a), 0.f, 1.f); return t * t * (3 - 2 * t); } IN float2 smoothstep(float2 a, float2 b, float2 x) { return {smoothstep(a.x, b.x, x.x), smoothstep(a.y, b.y, x.y)}; }

extern u32 array_length; IN u32 arrayLength(void*) { return array_length; } IN float distance(float3 a, float3 b) { return length(a - b); }
IN int4 mk4i(int a, int b, int c, int d) { return {a, b, c, d}; }
namespace w { IN float3 pow(float3 a, float3 b) { return {pow(a.x, b.x), pow(a.y, b.y), pow(a.z, b.z)}; } }
static inline float step(float e, float x) { return x < e ? 0.f : 1.f; }
IN float3 reflect(float3 i, float3 n) { return i - n * (2 * dot(n, i)); }
