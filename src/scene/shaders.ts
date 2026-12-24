export const common = /* glsl */ `
precision highp float; precision highp sampler2D;
uniform vec4 uB;            // west, north(z), width, depth in km
uniform float uVE; uniform vec3 uSun; uniform vec3 uSunCol, uAmb, uZen, uHor, uGlow;
uniform sampler2D tH, tN, tSky, tS, tNoise, tL, tFA, tFB; uniform float uMix;
float cloudAt(vec2 uv){ return smoothstep(.3, .95, mix(texture(tFA, uv).a, texture(tFB, uv).a, uMix)); }
vec2 toUV(vec2 xz){ return (xz - uB.xy) / uB.zw; }
float inside(vec2 uv){ vec2 a = smoothstep(vec2(0.), vec2(.03), uv) * smoothstep(vec2(0.), vec2(.03), 1.-uv); return a.x*a.y; }
float lit(vec2 uv, float y){ vec2 s = texture(tS, uv).rg; float w = .012 + s.g*.006; return smoothstep(-w, w, y - s.r + .012); }
vec3 skyCol(vec3 d){
  float h = clamp(d.y, 0., 1.);
  float az = max(dot(normalize(d.xz+1e-5), normalize(uSun.xz+1e-5)), 0.);
  vec3 c = mix(uHor, uZen, 1. - exp(-h*4.2));
  c += uGlow * pow(az, 3.) * exp(-h*7.);
  float m = max(dot(d, uSun), 0.);
  return c + uSunCol * (.05*pow(m, 60.) + .14*pow(m, 700.));
}`;

export const shadowFrag = /* glsl */ `
in vec2 vUv; out vec4 o;
void main(){
  vec2 p = uB.xy + vUv*uB.zw; float len = max(length(uSun.xz), 1e-4); vec2 d = uSun.xz/len; float tn = uSun.y/len;
  if (uSun.y < -.02) { o = vec4(99., 0., 0., 1.); return; }
  float s = -9., far = 0., t = .28, st = .2;
  for (int i=0;i<210;i++){
    vec2 uv = toUV(p + d*t); if (uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.) break;
    float h = textureLod(tH, uv, 0.).r - t*tn - t*t/14650.;
    if (h > s) { s = h; far = t; }
    if (t*tn > 4.7) break; t += st; st *= 1.012;
  }
  o = vec4(s, far, 0., 1.);
}`;

export const terrainVert = /* glsl */ `
out vec3 vW; 
void main(){
  vec4 w = modelMatrix * vec4(position.x, 0., position.z, 1.);
  float h = textureLod(tH, toUV(w.xz), 0.).r;
  vW = vec3(w.x, h, w.z);
  w.y = (h - position.y*.6) * uVE;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const terrainFrag = /* glsl */ `
in vec3 vW; out vec4 o; uniform float uSnow, uNight;
void main(){
  vec2 uv = toUV(vW.xz); vec3 n3 = texture(tN, uv).rgb; vec2 nn = (n3.xy*2.-1.) * 1.25;
  float water = smoothstep(.35,.65,n3.b); 
  vec3 N = normalize(vec3(nn.x, sqrt(max(1.-dot(nn,nn), .06)), -nn.y));
  float slope = 1. - N.y; float y = vW.y;
  float n = texture(tNoise, vW.xz*.11).r*.6 + texture(tNoise, vW.xz*.53).g*.4;
  vec3 field = mix(vec3(.105,.115,.062), vec3(.150,.128,.082), smoothstep(.35,.65,n));
  vec3 wood = vec3(.020,.034,.027); 
  float forest = smoothstep(.05,.16,slope + (n-.5)*.22) * (1.-smoothstep(1.65,2.0,y+(n-.5)*.3));
  vec3 rock = vec3(.13,.125,.125);
  vec3 a = mix(field, wood, forest*.9); a = mix(a, rock, smoothstep(.34,.6,slope)*smoothstep(1.2,2.,y));
  float snow = smoothstep(uSnow-.18, uSnow+.32, y + (n-.5)*.5 - forest*.28 - slope*.35) * (1.-smoothstep(.42,.75,slope)*.75);
  a = mix(a, vec3(.80,.84,.90), snow*(1.-forest*.55));
  a = mix(a, vec3(.018,.034,.045), water); N = normalize(mix(N, vec3(0.,1.,0.), water));
  float sv = texture(tSky, uv).r; float cl = cloudAt(uv); float vis = lit(uv, y) * (1. - .93*cl);
  vec3 amb = mix(uAmb, vec3(dot(uAmb, vec3(.33))) * vec3(.94,1.,1.08) * 1.12, cl);
  vec3 L = uSunCol * max(dot(N,uSun),0.) * 1.18 * vis + amb * (.22+.70*sv) * (.66+.34*N.y);
  vec3 c = a * L;
  vec3 V = normalize(vec3(vW.x, y*uVE, vW.z) - cameraPosition); vec3 Rf = reflect(V, vec3(0.,1.,0.));
  c += water * skyCol(Rf) * (.03 + .55*pow(1.-max(-V.y,0.),5.));
  float city = texture(tL, uv).r; float sp = texture(tNoise, vW.xz*3.1).r;
  c += uNight * vec3(1.,.62,.28) * city * (.35 + 2.6*smoothstep(.55,.8,sp)) * (1.-water) * .55;
  o = vec4(c, 1.);
}`;

export const compositeFrag = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D tC, tD; uniform mat4 uIVP; uniform vec3 uCam; uniform float uT, uNight, uFogMax, uExp; uniform int uSteps;
float gFogP;
float surf(vec2 xz){
  vec4 f = mix(texture(tFA, toUV(xz)), texture(tFB, toUV(xz)), uMix); gFogP = f.g;
  vec2 w = vec2(.013,-.006)*uT;
  // long swells stretched across the wind, then soft billows riding on them
  vec2 r = vec2(xz.x*.86 + xz.y*.5, (xz.y*.86 - xz.x*.5)*2.1);
  float a = textureLod(tNoise, r*.0085 + w*.3, 1.).r, b = textureLod(tNoise, r*.026 + a*.09 + w*.8, 1.5).g, c = textureLod(tNoise, xz*.085 + b*.10 - w, 1.).r;
  float m = 1. - abs(b*2.-1.);
  return f.r + (a-.5)*.17 + (m-.6)*.075 + (c-.5)*.045;
}
float hash(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
float h31(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
vec3 tone(vec3 x){ x *= uExp; const mat3 A = mat3(.842,.0423,.0424,.0784,.8785,.0784,.0792,.0792,.8791);
  x = A*max(x,1e-6); x = clamp((log2(x)+12.47393)/16.5,0.,1.);
  vec3 x2=x*x, x4=x2*x2; x = 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + .4298*x2 + .1191*x - .00232;
  const mat3 B = mat3(1.1969,-.0529,-.0530,-.0980,1.1519,-.0980,-.0990,-.0990,1.1511); x = B*x;
  x = pow(max(x,0.), vec3(1.32))*1.10; float l = dot(x, vec3(.2126,.7152,.0722)); return clamp(mix(vec3(l), x, 1.42)*1.0, 0., 1.); }
void main(){
  float dz = texture(tD, vUv).r; vec4 q = uIVP * vec4(vUv*2.-1., dz*2.-1., 1.); vec3 P = q.xyz/q.w;
  vec4 qf = uIVP * vec4(vUv*2.-1., 1., 1.); vec3 rd = normalize(qf.xyz/qf.w - uCam);
  bool sky = dz >= .99999; float tT = sky ? 1200. : length(P - uCam);
  vec3 bg = skyCol(rd);
  if (sky && uNight > .01 && rd.y > 0.) { vec3 g = floor(rd*340.); float s = h31(g); vec3 c = (g+.5)/340.; float r = length(normalize(c)-rd)*340.;
    bg += uNight * smoothstep(.9972,1.,s) * smoothstep(.75,.0,r) * vec3(.75,.85,1.) * .5 * smoothstep(.02,.3,rd.y); }
  vec3 col = sky ? bg : texture(tC, vUv).rgb;
  vec3 hz = skyCol(normalize(vec3(rd.x, .015, rd.z)));
  if (!sky) { float hf = exp(-max(P.y/uVE,0.)*.28); float ap = 1. - exp(-pow(tT*.0036*hf, 1.35)); vec2 euv = toUV(P.xz); ap = mix(1., ap, inside(euv)); col = mix(col, hz, ap); }
  float top = (uFogMax + .16)*uVE, t = 0., tEnd = tT;
  if (uCam.y > top) t = rd.y < 0. ? (top - uCam.y)/rd.y : 1e9;
  if (rd.y < 0.) tEnd = min(tEnd, uCam.y/-rd.y); else tEnd = min(tEnd, uCam.y < top ? (top-uCam.y)/max(rd.y,1e-4) : 0.);
  float T = 1.; vec3 acc = vec3(0.); float hitT = -1.; float nl = 0.; 
  float ph = .82 + 1.5*pow(max(dot(rd,uSun),0.), 7.);
  float j = hash(gl_FragCoord.xy);
  t += j*.12;
  for (int i=0;i<uSteps;i++){
    if (t >= tEnd || T < .015) break;
    vec3 p = uCam + rd*t; float y = p.y/uVE; vec2 uv = toUV(p.xz); float in_ = inside(uv);
    float s = surf(p.xz); float f = s - y; float pr = smoothstep(.22,.62,gFogP)*in_;
    if (f <= 0. || pr < .01) { t += clamp(-f*uVE/(abs(rd.y)+.22)*.75, .09+t*.0012, 7.); if (pr<.01 && f>0.) t += .6; continue; }
    if (hitT < 0.) { hitT = t; float e = .42 + t*.0030; float sx = surf(p.xz+vec2(e,0.)) , sz = surf(p.xz+vec2(0.,e)); vec3 N = normalize(vec3((s-sx)*3.4, e, (s-sz)*3.4)); nl = dot(N,uSun); surf(p.xz); }
    float ds = min(.05 + t*.0011 + f*.35, tEnd - t); 
    float den = 11.*pr*smoothstep(0.,.075,f); float a = 1.-exp(-den*ds);
    float cl = cloudAt(uv), vis = lit(uv, y) * (1. - .93*cl), sv = texture(tSky, uv).r;
    vec3 L = uSunCol * vis * clamp(nl*1.35+.16, .05, 1.25) * exp(-f*2.6) * ph * .82 + uAmb * (.45+.55*sv) * (.62+.38*exp(-f*5.)) * 1.05;
    L += uNight * vec3(1.,.58,.27) * textureLod(tL, uv, 3.).r * 1.15 * exp(-f*.6);
    acc += T*a*L*.86; T *= 1.-a; t += ds;
  }
  if (hitT > 0.) { float ap = 1.-exp(-pow(hitT*.0032,1.35)); acc = mix(acc, hz*(1.-T), ap); }
  col = col*T + acc;
  col = tone(col); col *= 1. - .16*pow(length(vUv-.5)*1.25, 3.);
  o = vec4(col + (hash(gl_FragCoord.xy+7.)-.5)/255., 1.);
}`;
