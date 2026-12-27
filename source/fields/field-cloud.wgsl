// Concatenate after complexComputeWgsl. The electron cloud of a scene's orbitals in the round: a lit skin where the
// density passes one level, a faint glow, and a quarter cut out. Lengths are world units from the cloud's centre, the
// third toward the viewer of the flat picture; `share` counts the density in units of `ref_`.
struct Cloud {
  right: vec4<f32>, down: vec4<f32>, near: vec4<f32>, // the screen's axes; w: world units a pixel, reach, the skin's level
  cut: vec4<f32>, other: vec4<f32>, // the normals of the cut's two sides; w: the density counted as 1, whether it is cut
  centre: vec4<f32>, // w: how many states
  size: vec4<f32>,   // the picture's pixels, and the pixel the camera's centre is drawn at
  camera: vec4<f32>, // the camera's centre, how far the cloud has opened, and pixels per pixel of the marched picture
  flat_: vec4<f32>,  // pixels per world unit of the flat picture, device pixels per CSS pixel
}
@group(0) @binding(0) var<uniform> cloud: Cloud;
// complex-plan.ts's records, their origin moved to the centre; the unused lanes w hold the third axis.
@group(0) @binding(1) var<storage,read> states: array<ComplexTerm>;
@group(1) @binding(0) var front_: texture_2d<f32>;
@group(1) @binding(1) var behind_: texture_2d<f32>;
@group(1) @binding(2) var picture: texture_2d<f32>;
@group(1) @binding(3) var smoothly: sampler;

@vertex fn cloud_vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(i&1u)*4.0-1.0,f32(i>>1u)*4.0-1.0,0.0,1.0);
}
fn psi_at(p: vec3<f32>) -> vec2<f32> {
  var sum=vec2<f32>(0.0);
  for(var k=0u;k<u32(cloud.centre.w);k++) {
    let term=states[k];
    let q=term.origin.xyz+term.dx.xyz*p.x+term.dy.xyz*p.y+vec3<f32>(term.origin.w,term.dx.w,term.dy.w)*p.z;
    sum+=ho_multiply(term.coefficient,cx_orbitalAmplitude(q,term.n,term.l,term.m,term.angularFrequency,term.wavenumber));
  }
  return sum;
}
fn hue(psi: vec2<f32>) -> vec3<f32> {
  // OKLab at one lightness, so that no phase looks stronger than another: phase 0 is orange, half a turn on blue.
  let u=psi/max(length(psi),1e-20);
  let c=vec2<f32>(0.42,0.907);
  let ab=0.135*vec2<f32>(u.x*c.x-u.y*c.y,u.x*c.y+u.y*c.x);
  let lms=0.74+vec3<f32>(0.3963377774*ab.x+0.2158037573*ab.y,-0.1055613458*ab.x-0.0638541728*ab.y,-0.0894841775*ab.x-1.2914855480*ab.y);
  let v=lms*lms*lms;
  return max(vec3<f32>(4.0767416621*v.x-3.3077115913*v.y+0.2309699292*v.z,-1.2684380046*v.x+2.6097574011*v.y-0.3413193965*v.z,-0.0041960863*v.x-0.7034186147*v.y+1.7076147010*v.z),vec3<f32>(0.0));
}
fn share(p: vec3<f32>) -> f32 { return ho_density(psi_at(p))/cloud.cut.w; }

struct Ray { at: vec3<f32>, along: vec3<f32>, half_: f32, open: vec2<f32>, face: f32 }
// Where a pixel's line of sight runs in the cloud; `open` is its stretch in the quarter taken out, `face` where that ends.
fn ray(pixel: vec2<f32>) -> Ray {
  let xy=(pixel-cloud.size.zw)*cloud.right.w;
  let along=-cloud.near.xyz;
  let from_=vec3<f32>(cloud.camera.xy,0.0)+cloud.right.xyz*xy.x+cloud.down.xyz*xy.y-cloud.centre.xyz;
  let at=from_-along*dot(from_,along);
  let half_=sqrt(max(cloud.down.w*cloud.down.w-dot(at,at),0.0));
  var out=Ray(at,along,half_,vec2<f32>(half_),1e9);
  if(cloud.other.w>0.0) {
    var open=vec2<f32>(-half_,half_);
    for(var k=0;k<2;k++) {
      let side=select(cloud.cut.xyz,cloud.other.xyz,k==1);
      let slope=dot(along,side);
      let place=-dot(at,side)/select(slope,1e-5,abs(slope)<1e-5);
      if(slope<0.0) { open.y=min(open.y,place); } else { open.x=max(open.x,place); }
    }
    if(open.y>open.x) { out.open=open; if(open.y<half_) { out.face=open.y; } }
  }
  return out;
}
fn slope_at(p: vec3<f32>) -> vec3<f32> {
  let e=vec2<f32>(0.004*cloud.down.w,0.0);
  return vec3<f32>(share(p+e.xyy)-share(p-e.xyy),share(p+e.yxy)-share(p-e.yxy),share(p+e.yyx)-share(p-e.yyx))/(2.0*e.x);
}
// The light comes over the viewer's left shoulder.
fn sun() -> vec3<f32> { return normalize(-0.55*cloud.right.xyz-0.65*cloud.down.xyz+0.75*cloud.near.xyz); }
fn lit_skin(p: vec3<f32>, grad: vec3<f32>) -> vec3<f32> {
  let normal=-grad/max(length(grad),1e-12);
  let facing=clamp(dot(normal,cloud.near.xyz),0.0,1.0);
  let lit=0.10+0.62*pow(0.5+0.5*dot(normal,sun()),2.0);
  let shine=0.16*pow(max(dot(normal,normalize(sun()+cloud.near.xyz)),0.0),36.0);
  let rim=pow(1.0-facing,3.0);
  return hue(psi_at(p))*(lit+0.30*rim)+vec3<f32>(shine+0.05*rim);
}

// Steps across the whole cloud; fewer are faster and lose thin gaps first.
const steps=72.0;
// What the skin hides of what lies behind it.
const cover=0.97;
// One stretch of the cloud: its light, and in alpha what still shows of what lies behind.
fn march(r: Ray, from_: f32, to_: f32, pixel: f32) -> vec4<f32> {
  if(to_<=from_) { return vec4<f32>(0.0,0.0,0.0,1.0); }
  // Steps crowd where the ray passes the nucleus.
  let tight=0.5*length(r.at)+0.05*cloud.down.w;
  let a=asinh(from_/tight); let b=asinh(to_/tight);
  let count=clamp(ceil(steps*(b-a)/(2.0*asinh(max(r.half_,1e-6)/tight))),2.0,steps);
  let step_=(b-a)/count;
  let level=cloud.near.w;
  var light=vec3<f32>(0.0); var through=1.0;
  var before=share(r.at+r.along*from_); var was=from_; var older=before;
  for(var i=1.0;i<=count;i+=1.0) {
    let t=tight*sinh(a+i*step_);
    let psi=psi_at(r.at+r.along*t);
    let now=ho_density(psi)/cloud.cut.w;
    if(before<level&&now>=level) {
      var lo=was; var hi=t; var lov=before; var hiv=now;
      for(var k=0;k<4;k++) {
        let mid=mix(lo,hi,clamp((level-lov)/max(hiv-lov,1e-9),0.05,0.95)); let v=share(r.at+r.along*mid);
        if(v<level) { lo=mid; lov=v; } else { hi=mid; hiv=v; }
      }
      let p=r.at+r.along*hi;
      light+=through*cover*lit_skin(p,slope_at(p)); through*=1.0-cover;
    }
    // A ray that just misses the skin takes a share of it, which smooths the outline.
    if(before<level&&before>0.5*level&&now<before&&older<before&&i>1.0) {
      let peak=before+0.125*(now-older)*(now-older)/max(2.0*before-now-older,1e-9);
      let p=r.at+r.along*was; let grad=slope_at(p);
      let part=cover*clamp(1.0-(level-peak)/(1.2*length(grad)*pixel),0.0,1.0);
      if(part>0.0) { light+=through*part*lit_skin(p,grad); through*=1.0-part; }
    }
    let kept=exp(-1.6*pow(min(0.5*(now+before),2.0),1.5)*(t-was)/cloud.down.w);
    light+=through*(1.0-kept)*0.55*hue(psi);
    through*=kept;
    // Nothing further back can show.
    if(through<0.01) { break; }
    older=before; before=now; was=t;
  }
  return vec4<f32>(light,through);
}
struct Layers { @location(0) front: vec4<f32>, @location(1) behind: vec4<f32> }
fn layers(r: Ray, pixel: f32) -> Layers {
  let clear=vec4<f32>(0.0,0.0,0.0,1.0);
  if(r.half_<=0.0) { return Layers(clear,clear); }
  let front=march(r,-r.half_,r.open.x,pixel);
  let faced=r.face<1e8&&share(r.at+r.along*r.face)>=cloud.near.w;
  // The cut's face hides all but a trace of it.
  if(faced) { return Layers(front,clear); }
  if(front.a<0.01) { return Layers(clear,front); }
  let rear=march(r,r.open.y,r.half_,pixel);
  // The two are kept apart only where the cut's face lies between them, or a seam would run where one takes over.
  return Layers(clear,vec4<f32>(front.rgb+front.a*rear.rgb,front.a*rear.a));
}
@fragment fn cloud_march(@builtin(position) at: vec4<f32>) -> Layers {
  return layers(ray(at.xy*cloud.camera.w),cloud.right.w*cloud.camera.w);
}

// Bicubic, in four reads: the coarser picture shows no grid.
fn soft(coarse: texture_2d<f32>, at: vec2<f32>) -> vec4<f32> {
  let size=vec2<f32>(textureDimensions(coarse)); let p=at*size-0.5; let i=floor(p); let f=p-i;
  let w0=(1.0-f)*(1.0-f)*(1.0-f)/6.0; let w1=(4.0-6.0*f*f+3.0*f*f*f)/6.0; let w3=f*f*f/6.0; let w2=1.0-w0-w1-w3;
  let g0=w0+w1; let g1=w2+w3; let h0=(i-0.5+w1/g0)/size; let h1=(i+1.5+w3/g1)/size;
  return (textureSampleLevel(coarse,smoothly,h0,0.0)*g0.x+textureSampleLevel(coarse,smoothly,vec2<f32>(h1.x,h0.y),0.0)*g1.x)*g0.y
    +(textureSampleLevel(coarse,smoothly,vec2<f32>(h0.x,h1.y),0.0)*g0.x+textureSampleLevel(coarse,smoothly,h1,0.0)*g1.x)*g1.y;
}
@fragment fn cloud_compose(@builtin(position) pixel: vec4<f32>) -> @location(0) vec4<f32> {
  let place=pixel.xy/cloud.size.xy;
  let back=mix(vec3<f32>(0.0060,0.0085,0.0150),vec3<f32>(0.0022,0.0032,0.0060),smoothstep(0.0,0.7,length((place-0.5)*vec2<f32>(1.0,0.8))));
  let r=ray(pixel.xy);
  var color=back;
  if(r.half_>0.0) {
    var solid=0.0; var face=vec3<f32>(0.0); var edge_=false;
    if(r.face<1e8) {
      let p=r.at+r.along*r.face; let psi=psi_at(p); let s=ho_density(psi)/cloud.cut.w; let level=cloud.near.w;
      let side=select(cloud.other.xyz,cloud.cut.xyz,abs(dot(p,cloud.cut.xyz))<abs(dot(p,cloud.other.xyz)));
      // How much the density on the face changes from one pixel to the next, from one step along each way on the face.
      let way=normalize(cross(side,select(vec3<f32>(1.0,0.0,0.0),vec3<f32>(0.0,1.0,0.0),abs(side.x)>0.5)));
      let step_=0.004*cloud.down.w;
      let rise=vec2<f32>(share(p+step_*way),share(p+step_*cross(side,way)))-s;
      let across=max(length(rise)/step_*cloud.right.w/max(abs(dot(side,cloud.near.xyz)),0.2),1e-7);
      let inside=(s-level)/across;
      // Full from the skin's level on: a ray that starts inside meets no skin behind, and would show a dark line.
      solid=clamp(inside+1.0,0.0,1.0);
      edge_=abs(inside)<4.0*cloud.camera.w;
      let bright=0.16+0.74*(1.0-exp(-2.2*pow(s,0.7)));
      let turned=0.80+0.20*dot(side,sun());
      face=hue(psi)*bright*turned+vec3<f32>(0.10)*(1.0-smoothstep(0.0,5.0,inside/max(cloud.flat_.y,1.0)));
    }
    // Along the cut's edge the coarser picture mixes what lies before and behind it: there each pixel marches itself.
    var front=vec4<f32>(0.0,0.0,0.0,1.0); var behind=vec4<f32>(0.0,0.0,0.0,1.0);
    if(edge_&&cloud.camera.w>1.0) {
      front=march(r,-r.half_,r.open.x,cloud.right.w);
      if(solid<1.0) { behind=march(r,r.open.y,r.half_,cloud.right.w); }
    } else {
      front=soft(front_,place); behind=soft(behind_,place);
    }
    color=front.rgb+front.a*mix(behind.rgb+behind.a*back,face,solid);
  }
  color*=1.25;
  // Bright cores go to white softly.
  let peak=max(color.r,max(color.g,color.b));
  color=color/(1.0+max(peak-0.6,0.0))+vec3<f32>(0.25)*max(peak-1.0,0.0)/(1.0+peak);
  // While it opens, the flat picture still lies on its sheet and fades.
  let fading=1.0-smoothstep(0.05,0.6,cloud.camera.z);
  if(fading>0.0) {
    let world=ray_sheet(pixel.xy);
    let at=(cloud.size.zw+(world-cloud.camera.xy)*cloud.flat_.x)/cloud.size.xy;
    let on=select(0.0,1.0,all(at>=vec2<f32>(0.0))&&all(at<=vec2<f32>(1.0)));
    color=mix(color,textureSampleLevel(picture,smoothly,at,0.0).rgb,fading*on);
  }
  return vec4<f32>(color,0.0);
}
// The world point under a pixel on the flat picture's sheet.
fn ray_sheet(pixel: vec2<f32>) -> vec2<f32> {
  let xy=(pixel-cloud.size.zw)*cloud.right.w;
  let p=cloud.right.xyz*xy.x+cloud.down.xyz*xy.y;
  return cloud.camera.xy+(p-cloud.near.xyz*p.z/max(cloud.near.z,0.2)).xy;
}
// The amplitudes on a plane through the centre, for the tests: nodes are counted in what the picture is made of.
@fragment fn cloud_values(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let r=ray(at.xy); let psi=psi_at(r.at);
  return vec4<f32>(psi,share(r.at)/cloud.near.w,1.0);
}
