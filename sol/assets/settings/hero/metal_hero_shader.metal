#include <metal_stdlib>
using namespace metal;

struct VertexOut {
  float4 position [[position]];
  float2 uv;
};

vertex VertexOut vertexShader(uint vid [[vertex_id]]) {
  VertexOut out;
  out.uv = float2((vid << 1) & 2, vid & 2);
  out.position = float4(out.uv * 2.0 - 1.0, 0.0, 1.0);
  out.uv.y = 1.0 - out.uv.y;
  return out;
}

// --- SDF raymarching for a 3D cursor arrow ---

float3 rotY(float3 p, float a) {
  float c = cos(a); float s = sin(a);
  return float3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

float3 rotX(float3 p, float a) {
  float c = cos(a); float s = sin(a);
  return float3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

// Signed distance to an arbitrary (convex or concave) polygon
// using winding-number parity for inside/outside
float sdCursorPoly(float2 p, thread float2* v, int n) {
  float d = dot(p - v[0], p - v[0]);
  float s = 1.0;
  for (int i = 0, j = n - 1; i < n; j = i, i++) {
    float2 e = v[j] - v[i];
    float2 w = p - v[i];
    float2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    // Winding number test
    bool c1 = p.y >= v[i].y;
    bool c2 = p.y <  v[j].y;
    bool c3 = (e.x * w.y > e.y * w.x);
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s *= -1.0;
  }
  return s * sqrt(d);
}

// Inspector pointer — traced from inspector_pointer_filled.svg
// SVG path bezier curves sampled and converted to shader coords
// (centered on 194x195 viewBox, y-flipped, normalized to -1..1)
float sdCursor2D(float2 p) {
  float2 v[15];

  // Top-left curve (the rounded tip of the pointer)
  v[0]  = float2(-0.94,  0.66);
  v[1]  = float2(-0.89,  0.90);
  v[2]  = float2(-0.79,  0.95);
  v[3]  = float2(-0.66,  0.94);

  // Straight edge to the right wing
  v[4]  = float2( 0.81,  0.36);

  // Rounded right corner
  v[5]  = float2( 0.91,  0.28);
  v[6]  = float2( 0.95,  0.17);
  v[7]  = float2( 0.92,  0.06);
  v[8]  = float2( 0.84, -0.03);

  // Inner edge down to the tail
  v[9]  = float2( 0.34, -0.33);

  // Straight edge to bottom point
  v[10] = float2( 0.02, -0.85);

  // Rounded bottom corner
  v[11] = float2(-0.07, -0.93);
  v[12] = float2(-0.18, -0.95);
  v[13] = float2(-0.29, -0.91);
  v[14] = float2(-0.36, -0.82);

  // Left edge back to start is implicit (v14 -> v0)

  float d = sdCursorPoly(p, v, 15);

  return d;
}

// Extrude 2D shape into 3D with rounded edges
float sdCursor3D(float3 p, float thickness) {
  float d2d = sdCursor2D(p.xy);
  float dz = abs(p.z) - thickness;
  return min(max(d2d, dz), 0.0) + length(max(float2(d2d, dz), 0.0));
}

float sceneSDF(float3 p, float t, float dragX, float dragY) {
  // Combine gentle auto-rotation with drag input
  float3 rp = rotY(p, t * 0.15 + dragX);
  rp = rotX(rp, sin(t * 0.1) * 0.1 + dragY);
  return sdCursor3D(rp, 0.12);
}

float3 sceneNormal(float3 p, float t, float dragX, float dragY) {
  float2 e = float2(0.001, 0.0);
  return normalize(float3(
    sceneSDF(p + e.xyy, t, dragX, dragY) - sceneSDF(p - e.xyy, t, dragX, dragY),
    sceneSDF(p + e.yxy, t, dragX, dragY) - sceneSDF(p - e.yxy, t, dragX, dragY),
    sceneSDF(p + e.yyx, t, dragX, dragY) - sceneSDF(p - e.yyx, t, dragX, dragY)
  ));
}

// 8x8 Bayer dither matrix
float bayer8(float2 pixelCoord) {
  float bayerMatrix[] = {
     0, 32,  8, 40,  2, 34, 10, 42,
    48, 16, 56, 24, 50, 18, 58, 26,
    12, 44,  4, 36, 14, 46,  6, 38,
    60, 28, 52, 20, 62, 30, 54, 22,
     3, 35, 11, 43,  1, 33,  9, 41,
    51, 19, 59, 27, 49, 17, 57, 25,
    15, 47,  7, 39, 13, 45,  5, 37,
    63, 31, 55, 23, 61, 29, 53, 21
  };
  int x = int(pixelCoord.x) % 8;
  int y = int(pixelCoord.y) % 8;
  return bayerMatrix[y * 8 + x] / 64.0;
}

struct Uniforms {
  float time;
  float dragX;
  float dragY;
};

fragment float4 fragmentShader(VertexOut in [[stage_in]],
                                constant Uniforms &u [[buffer(0)]]) {
  float2 uv = in.uv;
  float t = u.time * 0.5;

  // Camera
  float2 ndc = uv * 2.0 - 1.0;
  ndc.x *= 0.7;

  float3 ro = float3(0.0, 0.0, -4.0);
  float3 rd = normalize(float3(ndc, 1.6));

  // Raymarch
  float totalDist = 0.0;
  bool hit = false;
  float3 hitPos = float3(0.0);

  for (int i = 0; i < 96; i++) {
    hitPos = ro + rd * totalDist;
    float d = sceneSDF(hitPos, t, u.dragX, u.dragY);
    if (d < 0.001) { hit = true; break; }
    if (totalDist > 10.0) break;
    totalDist += d;
  }

  // Lighting
  float brightness = 0.0;

  if (hit) {
    float3 n = sceneNormal(hitPos, t, u.dragX, u.dragY);
    float3 viewDir = normalize(-rd);

    // Key light
    float3 l1 = normalize(float3(1.5, 2.0, -1.0));
    float diff1 = max(dot(n, l1), 0.0);

    // Fill light
    float3 l2 = normalize(float3(-1.0, 0.5, -1.5));
    float diff2 = max(dot(n, l2), 0.0) * 0.3;

    // Specular
    float3 h1 = normalize(l1 + viewDir);
    float spec = pow(max(dot(n, h1), 0.0), 64.0);

    // Fresnel rim
    float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 4.0);

    brightness = diff1 * 0.6 + diff2 + spec * 0.5 + fresnel * 0.3 + 0.1;
    brightness = clamp(brightness, 0.0, 1.0);
  } else {
    brightness = 0.0;
  }

  // Strong dark zones at top and bottom for text (solid black -> dither gradient)
  float topMask = smoothstep(0.0, 0.35, uv.y);   // top 35% fades from solid black
  float botMask = smoothstep(1.0, 0.82, uv.y);   // bottom 18% fades from solid black
  brightness *= topMask * botMask;

  // Dither with fine grid
  float2 pixelCoord = in.position.xy;
  float threshold = bayer8(pixelCoord);
  float dithered = brightness > threshold ? 1.0 : 0.0;

  float3 color = float3(dithered);
  return float4(color, 1.0);
}
