import * as THREE from 'three';
const $ = id => document.getElementById(id), Q = new URLSearchParams(location.search);
const canvas = $('c'), phone = matchMedia('(pointer:coarse)').matches || innerWidth < 720;

/* ---------- renderer: the head is drawn into a texture, then a style pass puts it on screen ---------- */
const gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
let dpr = Math.min(devicePixelRatio || 1, phone ? 2 : 1.75);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(22, 1, .05, 10);
gl.setClearColor(0, 1); // in the head texture alpha means "background shows here": cleared to 1, every surface brings it to 0
const rt = new THREE.WebGLRenderTarget(4, 4, { samples: 4, type: THREE.HalfFloatType }), rt2 = new THREE.WebGLRenderTarget(4, 4, { samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });   // rt2 is for the plain facts, with their depth
const head = new THREE.Group(), pivot = new THREE.Vector3(0, -.03, -.06);
scene.add(head);

/* ---------- uniforms shared by every material (all in head space, three.js axes) ---------- */
const U = {
  uEye: { value: new THREE.Vector3() }, uT: { value: 0 }, uWind: { value: .35 }, uLag: { value: new THREE.Vector2() },
  uGaze: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2() }, uPx: { value: 1 }, uF: { value: 0 }, uLamp: { value: new THREE.Vector4(0, .1, .6, 0) },
  uNew: { value: 1 }, uBlink: { value: 0 }, uData: { value: 0 }, uArt: { value: 0 }, uHatch: { value: .00155 }, uKeyT: { value: new THREE.Vector3(1, 1, 1) }, uShT: { value: new THREE.Vector3(1, 1, 1) }, uHairT: { value: new THREE.Vector3(1, 1, 1) }, uRimR: { value: new THREE.Vector3(.7, .86, .88) }, uRimL: { value: new THREE.Vector3(.98, .6, .36) }, uBreath: { value: 0 }, uSilk: { value: new THREE.Vector4(.10, .55, .015, 70) }, uDir: { value: new THREE.Vector3(1, 0, 0) }, uSM: { value: new THREE.Matrix4() }, tSM: { value: null },
};
const COMMON = /* glsl */`
uniform vec3 uEye,uKeyT,uShT,uHairT,uRimR,uRimL; uniform vec4 uLamp; uniform float uF,uData,uHatch;
vec3 unpackLight(vec3 l){ return l*l*2.56; }
float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec3 h33(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
vec3 dabs(vec3 p,vec3 d){ p-=d*dot(p,d)*.74; vec3 i=floor(p),f=fract(p),s=vec3(0.); float w=0.; for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){ vec3 o=vec3(x,y,z),r=h33(i+o),e=o+r-f; float k=exp(-26.*dot(e,e)); s+=h33(i+o+71.3)*k; w+=k; } return s/max(w,1e-9); }   // one random colour per brush dab, long along d
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+7.1; a*=.5; } return s/.9375; }
const vec3 LP[4]=vec3[4](vec3(.55,.85,.75),vec3(-.85,.05,.70),vec3(-.75,.35,-.45),vec3(.75,.35,-.50));
const vec3 LC[4]=vec3[4](vec3(1.2,1.16,1.12),vec3(.40,.39,.38),vec3(.27),vec3(.25,.26,.27));
float ggx(vec3 n,vec3 v,vec3 l,float a){ vec3 h=normalize(v+l); float nl=max(dot(n,l),0.),nv=max(dot(n,v),.05),nh=max(dot(n,h),0.),vh=max(dot(v,h),0.);
  float a2=a*a,d=nh*nh*(a2-1.)+1.; float D=a2/(3.14159*d*d),k=a*.5; float G=1./((nl*(1.-k)+k)*(nv*(1.-k)+k)); float F=.04+.96*pow(1.-vh,5.); return D*G*F*.25*nl; }
`;
const LID = `uniform float uBlink; vec3 lid(vec3 p,float a){ a*=uBlink; vec2 c=vec2(-.0178,.0353), d=p.zy-c; float s=sin(a),k=cos(a); d=vec2(d.x*k-d.y*s,d.x*s+d.y*k); return vec3(p.x,c.y+d.y,c.x+d.x); } float lidA(float w){ return w*1.6-.8; }`;
const ART = `uniform float uArt; vec3 art(vec3 p){ if(uArt<.5) return p; for(int i=0;i<2;i++){ vec2 d=p.xy-vec2(i==0?.031:-.031,.0348); p.xy+=d*(uArt>1.5?vec2(.24,.42):vec2(.10,.15))*exp(-dot(d,d)/.00042)*smoothstep(-.06,-.03,p.z); } return p; }`;
const UNPACK = `uniform float uBreath; vec3 unpackPos(vec3 p){ return p*vec3(.6,.8,.6)-vec3(.3,.5,.3); } ${ART}`;
const mats = [];
function mat(o) {
  const m = new THREE.ShaderMaterial({ blending: THREE.CustomBlending, blendSrc: o.transparent ? THREE.SrcAlphaFactor : THREE.OneFactor, blendDst: o.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: o.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor, ...o, glslVersion: THREE.GLSL3, uniforms: { ...U, ...(o.uniforms || {}) } });
  mats.push(m); return m;
}

/* ---------- load ---------- */
async function load() {
  const man = await (await fetch('../bust.json?v=12')).json();
  const r = await fetch('../bust.bin?v=12'); if (!r.ok) throw new Error('bust.bin ' + r.status);
  const total = +r.headers.get('content-length') || 12.9e6, rd = r.body.getReader(), chunks = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; $('lbar').style.width = Math.min(100, got / total * 100) + '%'; }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  const T = { uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array, uint32: Uint32Array };
  const get = k => new T[man[k].t](buf.buffer, man[k].off, man[k].n);
  const tl = new THREE.TextureLoader(), [tex, art, anim, pens] = await Promise.all(['skin', 'skin_art', 'skin_anime', 'skin_ink'].map(f => tl.loadAsync(`../${f}.jpg`))); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = art.anisotropy = anim.anisotropy = pens.anisotropy = 8;
  const cman = await (await fetch('../cloth.json?v=12')).json(), cr = await fetch('../cloth.bin?v=12'); if (!cr.ok) throw new Error('cloth.bin ' + cr.status); const cbuf = await cr.arrayBuffer();
  return { man, get, tex, art, anim, pens, cman, cbuf };
}
const geo = (A, idx) => { const g = new THREE.BufferGeometry(); for (const [k, a, n, norm = true] of A) g.setAttribute(k, new THREE.BufferAttribute(a, n, norm)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), .4); return g; };

/* ---------- skin ---------- */
function skin({ get, tex, art, anim, pens }) {
  const g = geo([['position', get('h_pos'), 4], ['normal', get('h_nor'), 4], ['uv', get('h_uv'), 2], ['aLight', get('h_light'), 4], ['aCol', get('h_col'), 4], ['aKey', get('h_key'), 4], ['aRest', get('h_rest'), 4]], get('h_idx'));
  const m = mat({ uniforms: { map: { value: tex }, tArt: { value: art }, tAnim: { value: anim }, tPens: { value: pens } },
    vertexShader: `${UNPACK} ${LID} in vec4 aLight,aCol,aKey,aRest; out vec3 vP,vN,vL,vK,vR; out vec2 vUv; out vec2 vM; out vec3 vC;
      void main(){ float la=lidA((aKey.a*255.*256.+aRest.a*255.)/65535.); vP=lid(unpackPos(position),la); vN=normal; { float s=sin(la*uBlink),k=cos(la*uBlink); vN.zy=vec2(vN.z*k-vN.y*s,vN.z*s+vN.y*k); } vP+=vN*uBreath*.0016*smoothstep(-.075,-.12,vP.y); { float open=max(smoothstep(-.19,-.15,vP.y),step(-.08,vP.z)*smoothstep(0.,.03,.035+(vP.y+.235)*.85-abs(vP.x+.012))), sh=mix(.80,1.,open); vL=aLight.rgb*sh; vK=aKey.rgb*sh; vR=aRest.rgb*sh; }   /* the body's light is baked without the shirt, so its skin keeps its colour wherever the cloth opens; under the cloth it is in the cloth's shade (.8 here is .64 of the light, kept as a square root) */ vUv=uv; vM=vec2(aLight.a,aCol.a); vC=aCol.rgb/.9*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(art(vP),1.); }`,
    fragmentShader: `${COMMON} uniform sampler2D map,tArt,tAnim,tPens; uniform highp sampler2D tSM; uniform mat4 uSM; uniform float uNew; in vec3 vP,vN,vL,vK,vR,vC; in vec2 vUv,vM; out vec4 o;
      float hairShadow(vec3 p){ vec3 c=(uSM*vec4(p,1.)).xyz*.5+.5; float a=h31(vec3(floor(gl_FragCoord.xy),uF*.37))*6.283, s=0.; for(int i=0;i<12;i++){ float t=a+float(i)*2.39996; s+=step(c.z-.005,texture(tSM,c.xy+vec2(cos(t),sin(t))*sqrt((float(i)+.5)/12.)*.0085).r); } return s/12.; }
      // --- painted by hand: the colours and the drawing come from skin_art.jpg; here they are split into a lit part and a part in shade, with a red edge between, and a thin light runs along each side
      float softShadow(vec3 p){ vec3 c=(uSM*vec4(p,1.)).xyz*.5+.5; float s=0.; for(int i=0;i<16;i++){ float t=float(i)*2.39996; s+=step(c.z-.005,texture(tSM,c.xy+vec2(cos(t),sin(t))*sqrt((float(i)+.5)/16.)*.011).r); } return smoothstep(.1,.9,s/16.); }
      vec3 painted(){
        vec3 n=normalize(vN), v=normalize(uEye-vP), rt=normalize(cross(vec3(0.,1.,0.),v)), K=unpackLight(vK)*mix(1.,softShadow(vP),.65*smoothstep(.040,.062,vP.y));
        float wob=vnoise(vP*vec3(90.,60.,90.))*.6+vnoise(vP*vec3(260.,170.,260.))*.4-.5, ao=smoothstep(.10,.34,vR.g);
        vec3 A=mix(vec3(.845,.655,.530),texture(tArt,vUv).rgb,vM.x)*mix(vec3(1.),clamp(vC,.6,1.25),.45);
        float t=sqrt(max(unpackLight(vR).g*.42+K.g,0.)/2.56)+wob*.035-.07*smoothstep(.2,-.6,n.x)-.13*(1.-uShT.g)*smoothstep(.75,-.3,n.x+n.y*.4);
        vec3 deep=A*vec3(.22,.205,.285), shade=A*vec3(.42,.375,.445)+vec3(.0,.010,.018), edge=A*vec3(.80,.685,.665)*mix(uShT,uKeyT,.65); deep*=uShT; shade*=uShT;
        vec3 c=mix(deep,shade,smoothstep(.10,.26,t)); c=mix(c,edge,smoothstep(.29,.39,t)); c=mix(c,A*vec3(.955,.94,.945)*uKeyT,smoothstep(.37,.53,t)); c=mix(c,(A*vec3(1.05,1.05,1.04)+.012)*uKeyT,smoothstep(.58,.74,t));
        float fr=1.-max(dot(n,v),0.)+wob*.05, sd=dot(n,rt), out_=smoothstep(.030,.048,abs(vP.x)+max(-.05-vP.y,0.));
        float up=smoothstep(-.60,-.15,n.y), r1=smoothstep(.80,.85,fr)*smoothstep(.45,.7,sd)*ao*out_*up*smoothstep(-.050,-.030,vP.z), r2=smoothstep(.74,.80,fr)*smoothstep(.4,.65,-sd)*ao*out_*up;
        c=mix(c,uRimR,r1*.75); c=mix(c,uRimL,r2*.75);
        return mix(c,vec3(.040,.038,.050),smoothstep(.60,.80,vM.y+(vnoise(vP*vec3(500.,60.,500.))-.5)*.5)); }
      float pen(vec3 p,vec3 dir,vec3 al,float w){ dir=normalize(dir); float s=dot(p,dir)/uHatch+(vnoise(p*75.)-.5)*1.1, id=floor(s), h=h31(vec3(id,dir.x*9.,3.)), f=fract(dot(p,normalize(al))/(uHatch*(9.+9.*h))+h*7.), a=max(fwidth(s),.03); float tp=smoothstep(0.,.30,f)*smoothstep(1.,.55,f); w*=(.65+.6*h)*mix(tp,1.,smoothstep(.42,.72,w)); float x=abs(fract(s)-.5)*2.; return w<=.02?0.:mix(smoothstep(1.-w-a*1.3,1.-w+a*1.3,x),w,smoothstep(.5,1.,a)); }
      vec3 penned(){
        vec3 n=normalize(vN), K=unpackLight(vK)*mix(1.,softShadow(vP),.9*smoothstep(.030,.055,vP.y)); float l=mix(1.,texture(tPens,vUv).r,vM.x), sc=(vnoise(vP*vec3(600.,170.,380.))-.5)*.16+(vnoise(vP*vec3(150.,110.,150.))-.5)*.10;
        float t=sqrt(max(unpackLight(vR).g*.12+K.g,0.)/2.56)-.06*smoothstep(.25,-.6,n.x), lam=smoothstep(-.25,.75,dot(n,normalize(vec3(.62,.50,.60)))); float g=min(t*1.7,lam+.12)+sc; float d=1.-smoothstep(.14,.84,g);
        float lim=mix(1.,.70,smoothstep(-.05,.35,n.x)); d=min(d,lim);
        float ink=pen(vP,vec3(.80,.55,.25),vec3(-.55,.80,0.),clamp((d-.13)*1.0,0.,.62)); ink=max(ink,pen(vP,vec3(.35,.90,.25),vec3(.90,-.35,0.),clamp((d-.50)*1.2,0.,.60))); ink=max(ink,smoothstep(.80,.86,d));
        ink=max(ink,1.-smoothstep(.35,.62,l)); ink=max(ink,smoothstep(.45,.55,vM.y)); return mix(vec3(.985),vec3(.03),ink); }
      vec3 anime(){
        vec3 n=normalize(vN), K=unpackLight(vK)*mix(1.,softShadow(vP),.8*smoothstep(.030,.050,vP.y));
        vec3 A=mix(vec3(.965,.805,.690),texture(tAnim,vUv).rgb,vM.x); float t=sqrt(max(unpackLight(vR).g*.30+K.g,0.)/2.56)-.05*smoothstep(.2,-.6,n.x); t=mix(t,.22+.42*dot(n,normalize(vec3(.40,.45,.80))),.62*smoothstep(-.075,-.050,vP.y)); t+=.14*exp(-dot((vP.xy-vec2(0.,-.041))/vec2(.030,.014),(vP.xy-vec2(0.,-.041))/vec2(.030,.014))); float w=max(fwidth(t),.006);
        float sh=1.-smoothstep(.29-w,.29+w,t), dk=1.-smoothstep(.12-w,.12+w,t); vec3 c=mix(A,A*vec3(.905,.795,.800),sh); c=mix(c,A*vec3(.74,.60,.68),dk);
        return mix(c,vec3(.085,.085,.145),smoothstep(.45,.55,vM.y)); }
      void main(){
        if(uData>3.5){ o=vec4(penned(),1.); return; }
        if(uData>2.5){ o=vec4(clamp(anime(),0.,1.),1.); return; }
        if(uData>1.5){ o=vec4(clamp(painted(),0.,1.),1.); return; }
        if(uData>.5){ vec3 b=mix(vec3(.258,.136,.074),texture(map,vUv).rgb,vM.x)*vC; float d=clamp(dot(b,vec3(.299,.587,.114))/.19,0.,1.), lip=smoothstep(.485,.44,b.g/b.r)*step(abs(vP.x-.0008),.0275)*step(abs(vP.y+.0445),.0125)*step(-.03,vP.z); o=vec4(mix(vL.g,.0,vM.y),lip>.5?.5+.5*d:.49*d,mix(.5,1.,vM.y),1.); return; }
        vec3 base=mix(vec3(.258,.136,.074),texture(map,vUv).rgb,vM.x)*vC*(1.+.06*(vnoise(vP*620.)-.5)+.05*(vnoise(vP*1600.)-.5)); base=mix(base,vec3(.016,.012,.010),vM.y);
        vec3 L=unpackLight(vL), v=normalize(uEye-vP), n=normalize(vN); if(uNew>.5){ float s=hairShadow(vP); L=unpackLight(vR)+unpackLight(vK)*vec3(mix(sqrt(s),s,.6),s,s); }
        vec3 bump=vec3(vnoise(vP*1500.),vnoise(vP*1500.+31.),vnoise(vP*1500.+67.))-.5; n=normalize(n+bump*.16);
        vec3 c=base*L; float sh=smoothstep(.04,.75,L.g); vec3 sp=vec3(0.);
        for(int i=0;i<4;i++){ vec3 l=normalize(LP[i]-vP); sp+=LC[i]*3.14159*ggx(n,v,l,.34)*(i==0?sh:.35+.65*sh); }
        float fr=.04+.5*pow(1.-max(dot(n,v),0.),5.); c+=sp*.62+vec3(.16,.165,.17)*fr*sh*.5;
        if(uLamp.w>0.){ vec3 l=uLamp.xyz-vP; float d2=dot(l,l); l/=sqrt(d2); vec3 w=vec3(.34,.14,.09); c+=uLamp.w*(base*max((dot(n,l)+w)/(1.+w),0.)+ggx(n,v,l,.34)*1.6)*.1/(d2+.06)*smoothstep(.0,.5,L.g+.15); }
        o=vec4(c,1.); }` });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = -1; return mesh;
}

/* ---------- the shirt: black silk, draped by a cloth simulation, with a soft collar, placket and buttons. Its light was baked in Blender; the sheen runs down the cloth and is made here, for each look ---------- */
function shirt({ get, cman, cbuf }) {
  const g = geo([['position', get('s_pos'), 4], ['aN', get('s_nor'), 4], ['aKey', get('s_key'), 4], ['aRest', get('s_rest'), 4], ['aB', get('s_bind'), 4, false], ['aW', get('s_bw'), 4]], get('s_idx'));
  /* the seams, measured where the cloth was cut (vS, Blender's axes: x across, y front to back, z up): armhole, shoulder seam, the yoke across the back, the placket's two rows of stitching, a chest pocket */
  const Q = cman.meta.seam, f = x => Number(x).toFixed(5), SEAM = !Q ? 'float seamD(vec3 p,float e){ return 1.; }' : `
      float segD(vec2 q,vec2 a,vec2 b){ vec2 e=b-a; q-=a; return length(q-e*clamp(dot(q,e)/dot(e,e),0.,1.)); }
      float seamD(vec3 p,float e){ float ax=abs(p.x), sl=${f((Q.xsp - Q.xap) / (Q.zsp - Q.zap))}, xa=${f(Q.xap)}+(p.z-(${f(Q.zap)}))*sl;
        float d=length(vec2((ax-xa)/sqrt(1.+sl*sl),max(${f(Q.zap)}-p.z,0.)));
        if(ax<xa+.004){ d=min(d,length(vec2(p.y-${f(Q.yf)},max(${f(Q.zap + .06)}-p.z,0.)))); d=min(d,length(vec2(p.z-(${f(Q.zy)}),max(${f(Q.yb)}-p.y,0.)))); }
        ${Q.edge ? 'd=min(d,min(min(abs(e-.005),abs(e-.032)),abs(e-.075)));                      // e: how far from its own front edge (the under front counts down from .1): the placket\'s two rows on the upper front, one row on the under one, all the way up to the collar' : ''}
        if(p.y<${f(Q.yfr)}){ ${Q.edge ? '' : `d=min(d,length(vec2(min(abs(p.x-(${f(Q.xe)})),abs(p.x-${f(Q.xs)})),max(p.z-(${f(Q.zpl)}),0.))));`}
          ${Q.pocket ? `if(p.x>0.){ vec2 q=p.xz, a=vec2(${f(Q.px0)},${f(Q.pz0)}), b=vec2(${f(Q.px1)},${f(Q.pz0)}), c=vec2(${f(Q.px0)},${f(Q.pz1)}), e=vec2(${f(Q.px1)},${f(Q.pz1)}), m=vec2(${f((Q.px0 + Q.px1) / 2)},${f(Q.pz1 - Q.pv)}), h=vec2(0.,${f(Q.ph)});
            d=min(d,min(min(segD(q,a,b),segD(q,a-h,b-h)),min(min(segD(q,a,c),segD(q,b,e)),min(segD(q,c,m),segD(q,e,m))))); }` : ''} }
        return d; }`;
  const sim = new THREE.DataTexture(new Float32Array(128 * 4), 128, 1, THREE.RGBAFormat, THREE.FloatType);
  const m = mat({ side: THREE.DoubleSide, uniforms: { tSim: { value: sim } },
    vertexShader: `${UNPACK} precision highp sampler2D; uniform sampler2D tSim; in vec4 aN,aKey,aRest,aB,aW,aS; out vec3 vP,vN,vK,vR,vS; out float vE; flat out float vId;
      vec3 moved(float i){ int k=int(i+.5); return texelFetch(tSim,ivec2(k%128,k/128),0).xyz; }                      // how far a point of the simulated cloth is from where it was draped
      void main(){ vN=normalize(aN.xyz+1e-5); vId=floor(aN.w*127./25.+.5); vP=unpackPos(position);
        if(vId<1.5) vP+=moved(aB.x)*aW.x+moved(aB.y)*aW.y+moved(aB.z)*aW.z+moved(aB.w)*aW.w;                                          // collar and buttons go with the cloth they sit on
        if(vId<1.5||vId>2.5) vP+=vN*uBreath*.0016*smoothstep(-.075,-.12,vP.y);                                        // (the cloth itself, id 2, is lifted by the chest it lies on)
        vK=aKey.rgb; vR=aRest.rgb; vS=aS.xyz*.8-.4; vE=aS.w*.1; gl_Position=projectionMatrix*modelViewMatrix*vec4(vP,1.); }`,
    fragmentShader: `${COMMON} uniform vec4 uSilk; in vec3 vP,vN,vK,vR,vS; in float vE; flat in float vId; out vec4 o;
      ${SEAM}
      // the sheen of silk: a soft streak that runs down the cloth (the threads go round the body), where the light and the eye meet
      float streak(vec3 n,vec3 v,vec3 l,vec3 t,float e){ vec3 h=normalize(l+v); float th=dot(t,h); return pow(max(1.-th*th,0.),e*.5)*smoothstep(-.05,.3,dot(n,l)); }
      float pen(vec3 p,vec3 dir,vec3 al,float w){ dir=normalize(dir); float s=dot(p,dir)/uHatch+(vnoise(p*75.)-.5)*1.1, id=floor(s), h=h31(vec3(id,dir.x*9.,3.)), f=fract(dot(p,normalize(al))/(uHatch*(9.+9.*h))+h*7.), a=max(fwidth(s),.03); float tp=smoothstep(0.,.30,f)*smoothstep(1.,.55,f); w*=(.65+.6*h)*mix(tp,1.,smoothstep(.42,.72,w)); float x=abs(fract(s)-.5)*2.; return w<=.02?0.:mix(smoothstep(1.-w-a*1.3,1.-w+a*1.3,x),w,smoothstep(.5,1.,a)); }
      void main(){
        if(vId>1.5&&vId<2.5&&vP.y<${cman.meta.zcut.toFixed(4)}) discard;                                    // the cloth hangs on below the bust's cut; it is drawn down to the cut
        vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; vec3 v=normalize(uEye-vP);
        float seam=0.; if(vId>1.5&&vId<2.5){ float d=seamD(vS,vE), a=max(.0009,fwidth(d)*.8), k=d/a; seam=exp(-k*k)*smoothstep(.006,.003,a);               // a seam: a narrow groove the cloth dips into, sewn where the pattern says
          vec3 px=dFdx(vP), py=dFdy(vP), gr=(dFdx(d)*cross(py,n)+dFdy(d)*cross(n,px))/(dot(px,cross(py,n))+1e-12); float gl=length(gr); if(gl>1e-4) n=normalize(n-gr/gl*min(gl,1.5)*1.1*k*exp(-k*k)*step(a,.0010)); }
        vec3 q=vP*vec3(60.,24.,60.); n=normalize(n+vec3(vnoise(q)-.5,0.,vnoise(q+17.)-.5)*.06);          // the folds are in the cloth itself now (simulated); only a faint unevenness of the weave here
        vec3 t=normalize(cross(vec3(0.,1.,0.),n)+vec3(1e-4,0.,0.)), K=unpackLight(vK), R=unpackLight(vR); float vis=smoothstep(.006,.10,K.g), fr=pow(1.-max(dot(n,v),0.),4.);
        bool button=vId>.5&&vId<1.5, gap=vId>2.5&&vId<3.5;
        float s=0., g=0.; for(int i=0;i<4;i++){ vec3 l=normalize(LP[i]-vP); float w=i==0?vis:.35+.65*vis; s+=LC[i].g*streak(n,v,l,t,button?400.:uSilk.w)*w; g+=LC[i].g*ggx(n,v,l,button?.22:.20)*w; }
        float shine=clamp(s*.55+g*.9+fr*.25*(.4+.6*vis),0.,1.)*(gap?0.:1.)*(1.-.55*seam);           // 0 matt black .. 1 the brightest sheen; the looks draw it each in their own way
        if(uData>3.5){                                                                // pen and ink: black, the sheen left as white strokes
          float w=clamp(shine*1.15-.10,0.,.75); float ink=pen(vP,vec3(.95,.12,.30),vec3(-.12,.99,0.),w); ink=max(ink,pen(vP,vec3(.70,.10,-.70),vec3(-.10,.99,0.),clamp(w-.35,0.,.5)));
          ink=max(ink,smoothstep(.35,.65,seam)*.9); o=vec4(mix(vec3(.03),vec3(.985),ink*(gap?0.:1.)),1.); return; }
        if(uData>2.5){                                                                // anime: two flat tones of blue-black, one band of sheen, a lighter edge
          float tt=sqrt(max(R.g*.30+K.g,0.)/2.56)-.05*smoothstep(.2,-.6,n.x), w=max(fwidth(tt),.006), hw=max(fwidth(shine),.01); vec3 A=button?vec3(.16,.16,.22):vec3(.115,.118,.165);
          vec3 c=mix(A,A*vec3(.60,.60,.70),1.-smoothstep(.20-w,.20+w,tt)); c=mix(c,vec3(.30,.32,.47),smoothstep(.50-hw,.50+hw,shine)); c=mix(c,vec3(.52,.55,.72),smoothstep(.78-hw,.78+hw,shine)); c=mix(c,vec3(.045,.045,.07),seam*.85); if(gap) c=vec3(.05,.05,.08);
          o=vec4(c,1.); return; }
        if(uData>1.5){                                                                // painted: blue-black cloth in bands, a cool sheen and the two rims of the head
          float wob=vnoise(vP*vec3(70.,40.,70.))*.6+vnoise(vP*vec3(200.,120.,200.))*.4-.5, tt=sqrt(max(R.g*.42+K.g,0.)/2.56)+wob*.04, sd=dot(n,normalize(cross(vec3(0.,1.,0.),v)));
          vec3 A=vec3(.052,.062,.080); vec3 c=mix(A*.55,A,smoothstep(.12,.26,tt)); c=mix(c,A*1.45*mix(uShT,uKeyT,.6),smoothstep(.30,.44,tt));
          c=mix(c,vec3(.17,.19,.22)*uKeyT,smoothstep(.32,.40,shine+wob*.08)); c=mix(c,vec3(.30,.32,.34)*uKeyT,smoothstep(.62,.70,shine+wob*.08)); c*=uHairT;
          float edge=smoothstep(.78,.86,1.-max(dot(n,v),0.)+wob*.05)*smoothstep(-.4,.2,n.y); c=mix(c,uRimR*.85,edge*smoothstep(.4,.7,sd)*.75); c=mix(c,uRimL,edge*smoothstep(.4,.7,-sd)*.75); c*=1.-.6*seam; if(gap) c=vec3(.012,.015,.02);
          o=vec4(clamp(c,0.,1.),1.); return; }
        if(uData>.5){ o=vec4(clamp((shine-.12)*1.15,0.,1.),1.,1.,1.); return; }                               // plain facts: drawn like hair, black with its shine
        vec3 base=gap?vec3(0.):button?vec3(.030,.030,.034):vec3(.012,.012,.014);
        vec3 c=base*(K+R)*(1.-.7*seam)+vec3(.94,.95,1.)*(s*(button?.05:uSilk.x)+g*(button?.9:uSilk.y))+vec3(1.,1.04,1.16)*uSilk.z*fr*(.35+.65*vis)*(gap?0.:1.);
        if(uLamp.w>0.){ vec3 l=uLamp.xyz-vP; float d2=dot(l,l); l/=sqrt(d2); c+=uLamp.w*(base*max(dot(n,l),0.)+.08*streak(n,v,l,t,70.)+ggx(n,v,l,.45)*.5)*.1/(d2+.06); }
        o=vec4(c,1.); }` });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = -2;
  /* the cloth: simulated in a worker (cloth.js), which is sent the head's pose each frame and sends back the surface to draw */
  const grp = new THREE.Group(); grp.add(mesh); const W = new Worker(new URL('./cloth.js?v=12', import.meta.url), { type: 'module' }); let bufs = null, busy = false, last = null, wait = 0, cm = null; const st = { ms: 0, sub: 0, W };
  const ready = new Promise((ok, bad) => { W.onerror = e => bad(new Error('cloth: ' + e.message));
    W.onmessage = e => { const d = e.data;
      if (d.ready) { const nr = d.nr, P = new Float32Array(nr * 3), N = new Float32Array(nr * 4).fill(2 * 25 / 127), put = (pos, nor) => { for (let k = 0; k < nr * 3; k += 3) { P[k] = (pos[k] + .3) / .6; P[k + 1] = (pos[k + 1] + .5) / .8; P[k + 2] = (pos[k + 2] + .3) / .6; } for (let i = 0; i < nr; i++) { N[i * 4] = nor[i * 3]; N[i * 4 + 1] = nor[i * 3 + 1]; N[i * 4 + 2] = nor[i * 3 + 2]; } };
        const cg = geo([['position', P, 3, false], ['aN', N, 4, false], ['aKey', d.key, 4], ['aRest', d.light, 4], ...(d.seam ? [['aS', d.seam, 4]] : [])], d.index); cg.attributes.position.setUsage(THREE.DynamicDrawUsage); cg.attributes.aN.setUsage(THREE.DynamicDrawUsage);
        sim.image = { data: new Float32Array(d.tw * d.th * 4), width: d.tw, height: d.th }; const show = (pos, nor, disp) => { put(pos, nor); cg.attributes.position.needsUpdate = cg.attributes.aN.needsUpdate = true; sim.image.data.set(disp); sim.needsUpdate = true; };
        show(d.rpos, d.rnor, d.disp); cm = new THREE.Mesh(cg, m); cm.renderOrder = -2; cm.frustumCulled = false; grp.add(cm); bufs = { pos: new Float32Array(nr * 3), nor: new Float32Array(nr * 3), disp: new Float32Array(d.tw * d.th * 4) }; st.show = show; ok(); return; }
      if (d.pos) { st.show(d.pos, d.nor, d.disp); bufs = { pos: d.pos, nor: d.nor, disp: d.disp }; busy = false; st.ms = d.ms; st.sub = d.sub; }
      if (d.check) console.log('cloth', JSON.stringify(d.check), JSON.stringify(d.P)); }; });
  const first = { pitch: 0, yaw: start.yaw, lift: 0 }; last = first; W.postMessage({ init: true, man: cman, buf: cbuf, pivot: { x: pivot.x, y: pivot.y, z: pivot.z }, pose: first }, [cbuf]);
  const tick = (dt, pose, breath) => { wait += dt; if (busy || !bufs) return; const b = bufs; bufs = null; busy = true; W.postMessage({ step: true, dt: Math.min(wait, .05), A: last, B: pose, breath, pos: b.pos, nor: b.nor, disp: b.disp }, [b.pos.buffer, b.nor.buffer, b.disp.buffer]); last = pose; wait = 0; };
  return { grp, ready, tick, st };
}

/* ---------- eyes: dark iris seen through a bent cornea, one window of light, gaze follows the pointer ---------- */
function eyes({ get }) {
  const g = geo([['position', get('e_pos'), 4], ['aN', get('e_nor'), 4, true], ['aLight', get('e_light'), 4]], get('e_idx'));
  const m = mat({ uniforms: {},
    vertexShader: `${UNPACK} in vec4 aN,aLight; uniform vec2 uGaze; out vec3 vP,vL; flat out float vS; void main(){ vP=unpackPos(position); vL=aLight.rgb; vS=sign(aN.w); gl_Position=projectionMatrix*modelViewMatrix*vec4(art(vP),1.); }`,
    fragmentShader: `${COMMON} uniform vec2 uGaze; in vec3 vP,vL; flat in float vS; out vec4 o; const float RI=.00575;
      vec3 ramp(float x){ vec3 c=mix(vec3(.012,.0052,.0024),vec3(.026,.0112,.0050),smoothstep(0.,.36,x)); c=mix(c,vec3(.043,.0195,.0088),smoothstep(.36,.47,x)); c=mix(c,vec3(.025,.0112,.0054),smoothstep(.47,.60,x)); c=mix(c,vec3(.016,.0078,.0042),smoothstep(.6,.8,x)); return mix(c,vec3(.0055,.0035,.0025),smoothstep(.8,1.,x)); }
      vec3 whites(float x){ vec3 c=mix(vec3(.33,.285,.255),vec3(.30,.245,.215),smoothstep(0.,.5,x)); c=mix(c,vec3(.24,.165,.14),smoothstep(.5,.74,x)); return mix(c,vec3(.15,.078,.064),smoothstep(.74,1.,x)); }
      float lamp(vec3 r,vec3 D,float hw,float hh,float ed,float st,bool bar){ D=normalize(D); vec3 U=normalize(cross(D,vec3(0,1,0))),V=cross(U,D); float u=dot(r,U),w=dot(r,V); float k=(1.-smoothstep(hw-ed,hw+ed,abs(u)))*(1.-smoothstep(hh-ed,hh+ed,abs(w)))*smoothstep(.3,.5,dot(r,D))*st; if(bar) k*=mix(.45,1.,smoothstep(.006,.016,abs(u-.01))); return k; }
      void main(){
        vec2 c=(vS>0.?vec2(.0310,.0345):vec2(-.0309,.0354))+uGaze; vec3 fl=vec3(vP.xy-c,0.); float r0=length(fl.xy); vec3 I=normalize(vP-uEye);
        vec3 dome=normalize(fl+vec3(0,0,.0092)), d=refract(I,dome,1./1.36); float q=max(1.-(r0/RI)*(r0/RI),0.), t=(.0008+.0024*q)/max(-d.z,.3); vec2 i=fl.xy+d.xy*t; float rr=length(i)/(RI*.97); vec2 dn=normalize(i+1e-6);
        vec3 pol=vec3(dn.x,rr*.22,dn.y); float f1=fbm(pol*13.),f2=vnoise(vec3(dn.x,rr*.08,dn.y)*34.); float rw=rr+(vnoise(vec3(dn,0.)*5.)-.5)*.10;
        vec3 iris=ramp(rw)*mix(.35,1.75,smoothstep(.3,.7,f1))*mix(.7,1.3,smoothstep(.35,.65,f2))*mix(.4,1.75,smoothstep(-.004,.0045,-i.y*.85-i.x*.35))*.62;
        iris=mix(vec3(.0009),iris,smoothstep(.315,.355,rw)); iris=mix(iris,vec3(.0055,.0045,.004),smoothstep(.86,1.,rr));
        vec2 c0=c-uGaze*.6; float an=abs(vP.x-c0.x)/.0125; vec3 sc=whites(an); float vn=abs(fbm(vP*330.+vec3(fbm(vP*160.)))-.5); sc=mix(sc,vec3(.36,.085,.065),(1.-smoothstep(0.,.018,vn))*.26*smoothstep(.4,.8,an));
        vec3 col=mix(iris,sc,smoothstep(.9,1.1,r0/RI)); vec3 L=unpackLight(vL); col*=L*mix(.34,1.,smoothstep(.0048,-.0012,vP.y-c0.y))*mix(.35,1.,smoothstep(0.,.7,L.g))*1.15;
        vec3 cc=vec3(vS>0.?.0299:-.0306,.0353,-.0178); float w=smoothstep(.96,1.12,r0/RI); vec3 n=normalize(mix(normalize(fl+vec3(0,0,.0088)),normalize(vP-cc),w)), r=reflect(I,n);
        float k=lamp(r,vec3(.46,.24,.82),.115,.13,.03,1.35,true)+lamp(r,vec3(-.42,-.30,.80),.20,.16,.12,.02,false)+lamp(r,vec3(.05,.66,.75),.75,.16,.14,.015,false); k*=mix(1.,.1,w);
        if(uData>3.5){ float x=r0/RI, y=vP.y-c0.y, th=atan(fl.y,fl.x), ray=abs(fract(th*5.6+.8*vnoise(vec3(th*3.,1.,2.)))-.5)*2., ink=smoothstep(.80,.88,x); ink=max(ink,smoothstep(.46,.41,x)); ink=max(ink,smoothstep(.40,.55,ray+.45*smoothstep(-.003,.004,fl.y)-.15)*step(x,.9)); ink*=smoothstep(1.06,1.0,x); ink=max(ink,smoothstep(.0020,.0030,y)); ink=max(ink,smoothstep(.0002,.0020,y)*step(.5,fract((fl.x+fl.y*.4)*1500.))*.9); ink=max(ink,smoothstep(1.02,1.12,an)*.9);
          float hl=smoothstep(1.1,.9,length((fl.xy-vec2(-.0016,.0016))/vec2(.0013,.0013))); o=vec4(mix(mix(vec3(.985),vec3(.03),ink),vec3(1.),hl),1.); return; }
        if(uData>2.5){ vec2 q=fl.xy*vec2(1.,.92); float x=length(q)/(RI*1.36), g=clamp(.5+fl.y/(RI*2.55),0.,1.); vec3 ir=mix(vec3(.93,.60,.28),vec3(.60,.30,.15),smoothstep(.10,.42,g)); ir=mix(ir,vec3(.20,.085,.075),smoothstep(.44,.66,g)); ir=mix(ir,vec3(.98,.76,.42),smoothstep(.30,.20,length((fl.xy-vec2(0.,-.0032))/vec2(.0105,.0052)))*.7); ir=mix(ir,vec3(.075,.040,.055),smoothstep(.43,.39,length(q*vec2(1.,.82))/(RI*1.36))); ir=mix(ir,vec3(.085,.045,.055),smoothstep(.84,.90,x));
          vec3 wh=mix(vec3(.985,.985,.99),vec3(.74,.76,.86),smoothstep(.0022,.0028,vP.y-c0.y)); vec3 e=mix(ir,wh,smoothstep(.97,1.03,x)); float hl=smoothstep(1.06,.94,length((fl.xy-vec2(-.0024,.0026))/vec2(.0019,.0022))); hl=max(hl,smoothstep(1.1,.9,length((fl.xy-vec2(.0026,-.0026))/vec2(.0010,.0011)))); o=vec4(mix(e,vec3(1.),hl),1.); return; }
        if(uData>1.5){ float x=r0/RI, y=vP.y-c0.y; vec3 ir=mix(vec3(.105,.060,.045),vec3(.40,.235,.135),smoothstep(.0030,-.0042,fl.y+fl.x*.2)); ir*=.86+.24*smoothstep(.45,.6,vnoise(vec3(dn*7.,2.))); ir=mix(vec3(.035,.022,.028),ir,smoothstep(.40,.50,x)); ir=mix(ir,vec3(.05,.03,.035),smoothstep(.80,.93,x));
          vec3 wh=mix(vec3(.86,.835,.80),vec3(.72,.55,.50),smoothstep(.55,1.05,an)); vec3 e=mix(ir,wh,smoothstep(.97,1.05,x)); e=mix(e*vec3(.36,.30,.34),e,smoothstep(.0042,.0016,y+.0012*vnoise(vP*400.)))*mix(.75,1.,smoothstep(.05,.35,L.g));
          vec2 hp=fl.xy-vec2(.0019,.0023); float hl=smoothstep(.00125,.00095,max(abs(hp.x)*.95,abs(hp.y)*1.15)+.0002*vnoise(vP*3000.)); vec2 h2=fl.xy-vec2(-.0021,-.0024); hl=max(hl,.55*smoothstep(.00085,.0005,length(h2*vec2(.8,1.3))));
          e*=mix(vec3(1.),uKeyT,.75); o=vec4(mix(e,vec3(1.,.985,.95),hl),1.); return; }
        if(uData>.5){ o=vec4(clamp(sqrt(dot(col,vec3(.299,.587,.114)))*1.9+k,0.,1.),.5,0.,1.); return; }
        o=vec4(col+vec3(.93,.97,1.)*k,1.); }` });
  return new THREE.Mesh(g, m);
}
function bits({ get }) {
  const g = geo([['position', get('b_pos'), 4], ['normal', get('b_nor'), 4], ['aCol', get('b_col'), 4]], get('b_idx'));
  return new THREE.Mesh(g, mat({ vertexShader: `${UNPACK} in vec4 aCol; out vec3 vP,vN,vC; void main(){ vP=unpackPos(position); vN=normal; vC=aCol.rgb; gl_Position=projectionMatrix*modelViewMatrix*vec4(art(vP),1.); }`,
    fragmentShader: `${COMMON} in vec3 vP,vN,vC; out vec4 o; void main(){ vec3 c=unpackLight(vC)/4.; if(uData>1.5){ o=vec4(pow(max(c,0.),vec3(.45))*vec3(1.,.82,.80),1.); return; } if(uData>.5){ o=vec4(clamp(sqrt(c.g)*1.6,0.,1.),.45,.5,1.); return; } vec3 v=normalize(uEye-vP); c+=ggx(normalize(vN),v,normalize(LP[0]-vP),.3)*1.2*smoothstep(.0,.08,c.r); o=vec4(c,1.); }` }));
}

/* ---------- lashes, brows and short hairs: thin ribbons whose points live in a texture ---------- */
function dataTex(pos, aux) {
  const W = 2048, n = pos.length / 4, H = Math.ceil(n / W), P = new Float32Array(W * H * 4), A = new Uint8Array(W * H * 4);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) P[i * 4 + k] = k === 1 ? pos[i * 4 + k] / 65535 * .8 - .5 : pos[i * 4 + k] / 65535 * .6 - .3; P[i * 4 + 3] = pos[i * 4 + 3] / 65535; }
  A.set(aux); const t = new THREE.DataTexture(P, W, H, THREE.RGBAFormat, THREE.FloatType), a = new THREE.DataTexture(A, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.needsUpdate = a.needsUpdate = true; return [t, a];
}
function fine(pos, aux, n, k) {
  const g = new THREE.InstancedBufferGeometry(), v = [], ix = [];
  for (let i = 0; i < k; i++) { v.push(i, -1, 0, i, 1, 0); if (i < k - 1) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.instanceCount = n; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), .5);
  const [tP, tA] = dataTex(pos, aux);
  const m = mat({ side: THREE.DoubleSide, alphaToCoverage: true, uniforms: { tP: { value: tP }, tA: { value: tA }},
    vertexShader: `precision highp sampler2D; ${COMMON} uniform sampler2D tP,tA; uniform float uPx; ${LID} ${ART} out vec3 vC,vK;
      const int K=${k};
      ivec2 at(int i){ int j=gl_InstanceID*K+i; return ivec2(j%2048,j/2048); }
      vec3 rotY(vec3 p,float a){ float s=sin(a),c=cos(a); p.z+=.05; p=vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x); p.z-=.05; return p; }
      vec3 rotX(vec3 p,float a){ float s=sin(a),c=cos(a); p.z+=.05; p=vec3(p.x,c*p.y-s*p.z,s*p.y+c*p.z); p.z-=.05; return p; }
      vec3 point(int i,vec3 root,float rnd){ ivec2 a=at(i); vec3 p=texelFetch(tP,a,0).xyz;
        p=art(lid(p,lidA(texelFetch(tP,a,0).w)));
        return p; }
      void main(){ int i=int(position.x); vec3 root=texelFetch(tP,at(0),0).xyz; vec4 a=texelFetch(tA,at(i),0); vec3 p=point(i,root,a.a), p0=point(max(i-1,0),root,a.a), p1=point(min(i+1,K-1),root,a.a);
        vec3 T=normalize(p1-p0+1e-7); vec4 mv=modelViewMatrix*vec4(p,1.); vec3 tv=normalize((modelViewMatrix*vec4(T,0.)).xyz), side=normalize(cross(tv,normalize(mv.xyz)));
        float u=float(i)/float(K-1), px=-mv.z*uPx;
        float w=a.r*.0001*mix(1.,.18,u)*1.25*(uArt>.5&&root.y>.047?1.8:1.); bool off=uArt>.5&&abs(root.x)>.052||uArt>1.5&&root.y>.047;
        float hw=off?0.:max(w,px*.55); mv.xyz+=side*hw*position.y; gl_Position=projectionMatrix*mv;
        vC=mix(vec3(.0062,.0054,.0050),vec3(.0105,.0075,.006),a.g); vK=vec3(w/hw,a.a,u);
      }`,
    fragmentShader: `uniform float uF,uData; in vec3 vC; in vec3 vK; out vec4 o; float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
      void main(){ float n=h31(vec3(floor(gl_FragCoord.xy),floor(vK.y*255.)*1.37+floor(vK.z*13.)*.11+uF*.618)); float a=uData>1.5?smoothstep(.10,.34,vK.x):clamp((vK.x-n)*1.6+.55,0.,1.); if(a<.12) discard; o=uData>1.5?vec4(.085,.055,.058,a):uData>.5?vec4(0.,0.,1.,a):vec4(vC,a); }` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 2; return mesh;
}

/* ---------- hair: ribbons moved by wind and turning in the vertex shader, lit by two bands of light per lamp, shaded by the locks around them, thin on the surface and wide only deep inside ---------- */
function strands2(pos, aux, lit, n, k) {
  const g = new THREE.InstancedBufferGeometry(), v = [], ix = [];
  for (let i = 0; i < k; i++) { v.push(i, -1, 0, i, 1, 0); if (i < k - 1) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.instanceCount = n; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), .5);
  const [tP, tA] = dataTex(pos, aux), [, tL] = dataTex(pos, lit), uniforms = { tP: { value: tP }, tA: { value: tA }, tL: { value: tL }, uW: { value: 1e-4 }, uN: { value: 1e-4 } };
  const HEAD = `precision highp sampler2D; ${COMMON} uniform sampler2D tP,tA,tL; uniform float uT,uWind,uW,uN,uPx; uniform vec2 uLag; uniform vec3 uDir; const int K=${k};
      ivec2 at(int i){ int j=gl_InstanceID*K+i; return ivec2(j%2048,j/2048); }
      vec3 rotY(vec3 p,float a){ float s=sin(a),c=cos(a); p.z+=.05; p=vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x); p.z-=.05; return p; }
      vec3 rotX(vec3 p,float a){ float s=sin(a),c=cos(a); p.z+=.05; p=vec3(p.x,c*p.y-s*p.z,s*p.y+c*p.z); p.z-=.05; return p; }
      vec3 point(int i,vec3 root,float rnd){ ivec2 a=at(i); vec3 p=texelFetch(tP,a,0).xyz;
        float f=texelFetch(tA,a,0).r; if(f>.003){
          float ph=root.x*17.+root.z*13.+rnd*.9, G=length(uDir), br=dot(p,uDir)/(G+1e-4);
          vec3 w=vec3(sin(uT*1.35+ph+p.y*9.)+.35*sin(uT*3.1+ph*2.+p.y*22.),.22*sin(uT*1.9+ph),.75*sin(uT*1.1+ph*1.3+p.y*7.))*uWind*.020;
          w+=uDir*.034*(.72+.34*sin(uT*5.2-br*26.+ph*.35)+.14*sin(uT*11.3-br*60.+ph*2.3+rnd*4.))+vec3(0.,.010,0.)*G*sin(uT*6.1-br*30.+ph);
          w*=f; vec3 o=normalize((p-vec3(0.,.02,-.055))*vec3(1.,.6,1.)); w-=o*min(dot(w,o),0.)*.8; p+=w;
          p=rotX(rotY(p,uLag.x*f),uLag.y*f); }
        return p; }
`;
  const m = mat({ side: THREE.DoubleSide, alphaToCoverage: true, uniforms, vertexShader: `${HEAD} out vec3 vC,vK;
      vec3 shade(vec3 p,vec3 T,vec3 v,float u,vec4 a,vec4 s,vec3 root){
        float lock=vnoise(root*140.)*.65+vnoise(root*420.)*.35, ao=a.g, jit=(a.a-.5)*.14+(lock-.5)*.12, tv=dot(T,v); vec3 vp=normalize(v-T*tv+1e-5);
        float tip=smoothstep(.25,1.,u); vec3 base=vec3(.0072,.0057,.0049)*mix(.45,1.7,tip)*(.65+.7*lock);
        vec3 c=base*(.12+1.1*ao)+vec3(.0075,.0079,.0088)*ao*(1.-tv*tv)*(.5+1.*lock);
        for(int i=0;i<4;i++){ vec3 l=normalize(LP[i]-p); float sh=i==0?a.b:i==1?s.r*.75:(LP[i].x*p.x>0.?s.g:s.g*.15), tl=dot(T,l), th=dot(T,normalize(l+v)); vec3 lp=normalize(l-T*tl+1e-5); float cp=dot(lp,vp), nr=sqrt(max(.5+.5*cp,0.));
          float r0=exp(-pow((th+.07+jit)/.095,2.)), r1=exp(-pow((th+.03+jit)/.30,2.)), r2=exp(-pow((th-.13+jit*1.6)/.20,2.));
          vec3 k=vec3(.078,.081,.088)*r0*nr*(.25+1.3*a.a)+vec3(.014,.0142,.015)*r1*nr+vec3(.026,.020,.016)*r2*(.2+1.4*lock)+vec3(.085,.040,.018)*pow(max(-cp,0.),5.)*r1*(.2+.8*tip)*ao;
          c+=LC[i]*sh*.88*(base*sqrt(max(1.-tl*tl,0.))*.9+k); }
        if(uLamp.w>0.){ vec3 l=uLamp.xyz-p; float d2=dot(l,l); l/=sqrt(d2); float th=dot(T,normalize(l+v)); c+=uLamp.w*(.09*exp(-pow(th/.16,2.))+base)*ao*.1/(d2+.06); }
        return c; }
      void main(){ int i=int(position.x); vec4 r4=texelFetch(tP,at(0),0); vec3 root=r4.xyz; vec4 a=texelFetch(tA,at(i),0), s=texelFetch(tL,at(i),0); vec3 p=point(i,root,a.a), p0=point(max(i-1,0),root,a.a), p1=point(min(i+1,K-1),root,a.a);
        vec3 T=normalize(p1-p0+1e-7); vec4 mv=modelViewMatrix*vec4(p,1.); vec3 tv=normalize((modelViewMatrix*vec4(T,0.)).xyz), side=normalize(cross(tv,normalize(mv.xyz)));
        float u=float(i)/float(K-1), px=-mv.z*uPx, dens=texelFetch(tP,at(i),0).w, deep=(1.-smoothstep(.10,.42,a.g))*smoothstep(.15,.5,dens);
        float w=mix(uN*(.75+.5*a.a)*(1.+.6*(1.-smoothstep(.12,.5,u))),uW,deep)*(1.-.72*smoothstep(.55,1.,u)), hw; hw=max(w,px*.55); if(uData>1.5&&(root.z>-.035||p.z>-.045&&p.y<.085&&abs(p.x)<.072)) hw=0.; mv.xyz+=side*hw*position.y; gl_Position=projectionMatrix*mv;
        vC=shade(p,T,normalize(uEye-p),u,a,s,root); vK=vec3(w/hw*(1.-.45*smoothstep(.75,1.,u)),a.a,u);
        if(uData>1.5) vC=mix(vec3(.045,.043,.058),vec3(.16,.155,.185),smoothstep(.2,.9,a.g*(.4+.6*a.b))*a.a); }`,
    fragmentShader: `uniform float uF,uData; in vec3 vC,vK; out vec4 o; float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
      void main(){ float n=h31(vec3(floor(gl_FragCoord.xy),floor(vK.y*255.)*1.37+floor(vK.z*13.)*.11+uF*.618)); float a=uData>1.5?smoothstep(.10,.34,vK.x):clamp((vK.x-n)*1.6+.55,0.,1.); if(a<.12) discard; o=uData>3.5?vec4(.03,.03,.03,a):uData>2.5?vec4(.070,.070,.125,a):uData>1.5?vec4(vC,a):uData>.5?vec4(clamp((pow(max(dot(vC,vec3(.299,.587,.114)),0.),.4)-.12)*3.,0.,1.),0.,1.,a):vec4(vC,a); }` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 1;
  const g2 = g.clone(); g2.instanceCount = n; const sm = new THREE.Mesh(g2, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, colorWrite: false, uniforms: { ...U, ...uniforms }, vertexShader: `${HEAD} uniform mat4 uSM;
      void main(){ int i=int(position.x); vec3 root=texelFetch(tP,at(0),0).xyz; vec4 a=texelFetch(tA,at(i),0); vec3 p=point(i,root,a.a), p0=point(max(i-1,0),root,a.a), p1=point(min(i+1,K-1),root,a.a); vec4 q=uSM*vec4(p,1.); vec2 d=normalize((uSM*vec4(p1-p0,0.)).xy+1e-7); q.xy+=vec2(-d.y,d.x)*.0012*position.y*(1.-.6*float(i)/float(K-1)); gl_Position=q; }`, fragmentShader: `out vec4 o; void main(){ o=vec4(1.); }` })); sm.frustumCulled = false;
  /* locks: each follows one strand; a blade three points wide, broad in the middle and pointed at its end */
  const g3 = new THREE.InstancedBufferGeometry(), v3 = [], i3 = [], hull = new THREE.Vector3();
  for (let i = 0; i < k; i++) { v3.push(i, -1, 0, i, 0, 0, i, 1, 0); if (i < k - 1) for (const s of [0, 1]) { const a = i * 3 + s; i3.push(a, a + 1, a + 3, a + 1, a + 4, a + 3); } }
  g3.setAttribute('position', new THREE.Float32BufferAttribute(v3, 3)); g3.setIndex(i3); g3.instanceCount = k > 12 ? 420 : 900; g3.boundingSphere = new THREE.Sphere(hull, .5);
  const lk = new THREE.Mesh(g3, mat({ side: THREE.DoubleSide, alphaToCoverage: true, uniforms: { ...uniforms, uWide: { value: k > 12 ? .0100 : .0090 } }, vertexShader: `${HEAD} uniform float uWide; out vec3 vP,vT,vO,vS; out vec4 vQ; out vec3 vI;
      vec3 along(float f,vec3 root,float rnd){ f=clamp(f,0.,float(K-1)); int j=int(min(f,float(K-2))); return mix(point(j,root,rnd),point(j+1,root,rnd),f-float(j)); }
      void main(){ int i=int(position.x); vec3 root=texelFetch(tP,at(0),0).xyz; vec4 a=texelFetch(tA,at(i),0); float u=float(i)/float(K-1), id=h31(root*913.+3.), cut=1.;
        for(int j=1;j<K;j++){ vec3 q=texelFetch(tP,at(j),0).xyz; if(q.z>-.040&&q.y<.052+.016*id&&q.x>-.046&&q.x<.068){ cut=max(float(j)/float(K-1),.2); break; } }      // a lock that would hang over the eyes ends at the brow
        float f=float(i)*cut; vec3 p=along(f,root,a.a), p0=along(f-1.,root,a.a), p1=along(f+1.,root,a.a); vec3 T=normalize(p1-p0+1e-7), v=normalize(uEye-p), O=normalize((p-vec3(0.,.02,-.055))*vec3(1.,.8,1.)), s1=normalize(cross(T,O)+1e-6), s2=normalize(cross(T,v)+1e-6); if(dot(s1,s2)<0.) s1=-s1; vec3 side=normalize(mix(s1,s2,.6));
        float w=uWide*(.55+.8*id)*mix(.75,1.,step(.99,cut))*step(.035,distance(texelFetch(tP,at(K-1),0).xyz,root))*mix(.75,1.,smoothstep(0.,.3,u))*pow(max(1.-smoothstep(.40,1.,u),0.),.75)+.0002;
        if(uData>3.5){ float i2=h31(root*577.+1.), top=smoothstep(.055,.115,root.y); w=uWide*(.50+.55*id)*smoothstep(0.,.06,u+.03)*pow(1.-u,.8)+.00015; p+=O*(1.-.75*smoothstep(.2,.8,O.z))*(.003+(.010+.026*top*i2)*u*u)+side*(i2-.5)*.034*u*u+vec3(0.,.016*top*u*(1.-u)*i2,0.); }
        p+=side*w*position.y+O*(1.-abs(position.y))*w*.35+O*(id-.5)*.0035; vP=p; vT=T; vO=O; vS=side; vQ=vec4(position.y,u,id,w); vI=vec3(a.g,a.b,texelFetch(tL,at(i),0).r); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: `${COMMON} in vec3 vP,vT,vO,vS,vI; in vec4 vQ; out vec4 o;
      void main(){ float x=vQ.x, u=vQ.y, id=vQ.z; float b1=vnoise(vec3(x*2.2+id*60.,u*1.6,id*91.)), b2=vnoise(vec3(x*6.+id*40.,u*2.6,id*37.)), b3=vnoise(vec3(x*15.+id*20.,u*4.,id*17.));
        if(abs(x)>1.-.30*smoothstep(.3,1.,u)*step(.55,b2)) discard; if(u>.6&&b1<.40*smoothstep(.6,1.,u)) discard;
        if(uData>3.5){ vec3 T=normalize(vT), vv=normalize(uEye-vP), nO=normalize(vO), l=normalize(vec3(.62,.60,.50)); float th=dot(T,normalize(l+vv)), g=exp(-pow((th+.06+(id-.5)*.6)/.26,2.))*smoothstep(-.1,.6,dot(nO,l))*smoothstep(.1,.5,vI.x), k=x*2.6+id*31., a=max(fwidth(k),.02), w=clamp((g-.34+(b1-.5)*.6)*1.5,0.,.55)*smoothstep(.02,.2,u)*smoothstep(1.,.6,u), s=w<=.04?0.:smoothstep(1.-w-a*1.2,1.-w+a*1.2,1.-abs(fract(k)-.5)*2.); s=max(s,smoothstep(.80,.92,x)*step(.30,b1)*smoothstep(-.35,.25,dot(nO,l))*smoothstep(.97,.8,u)); o=vec4(mix(vec3(.03),vec3(.985),s),1.); return; }
        if(uData>2.5){ vec3 nO=normalize(vO), vv=normalize(uEye-vP); float ln=smoothstep(.80,.92,abs(x)+.06*b2), lit=dot(nO,normalize(vec3(-.35,.75,.55)))+(id-.5)*.30+.16*(b1-.5), y=vP.y-.094+.010*(b3-.5)+.012*(id-.5)+.06*(vP.x*vP.x)*8., ring=smoothstep(.011,.009,abs(y+.006*abs(x)))*smoothstep(.25,.5,dot(nO,vv))*step(.30,b2);
          vec3 c=mix(vec3(.085,.085,.150),vec3(.155,.160,.255),smoothstep(.30,.34,lit)*smoothstep(.10,.30,vI.x)); c=mix(c,vec3(.50,.58,.78),ring*.85); o=vec4(mix(c,vec3(.040,.036,.075),ln*.8),1.); return; }
        vec3 T=normalize(vT), v=normalize(uEye-vP), n=normalize(normalize(vO)+normalize(vS)*x*.9), l=normalize(LP[0]-vP), rt=normalize(cross(vec3(0.,1.,0.),v)); float th=dot(T,normalize(l+v)), ao=smoothstep(.05,.55,vI.x);
        float band=exp(-pow((th+.06+(id-.5)*.34)/.20,2.)), dif=smoothstep(-.1,.9,dot(n,l)), s=ao*(.14+.32*dif*(.45+.55*vI.y)+.50*band*(.35+.65*vI.y)*(.55+.9*id))+ao*(.30*exp(-pow((dot(T,normalize(normalize(LP[2]-vP)+v))+.06+(id-.5)*.34)/.22,2.))*smoothstep(-.1,.7,dot(n,normalize(LP[2]-vP)))+.30*exp(-pow((dot(T,normalize(normalize(LP[3]-vP)+v))+.06+(id-.5)*.34)/.22,2.))*smoothstep(-.1,.7,dot(n,normalize(LP[3]-vP))))+(b1-.5)*.17+(b2-.5)*.07-.18*smoothstep(.4,1.,-x);
        vec3 c=mix(vec3(.030,.029,.040),vec3(.066,.063,.080),smoothstep(.06,.20,s)); c=mix(c,vec3(.125,.120,.142),smoothstep(.27,.40,s)); c=mix(c,vec3(.225,.222,.250),smoothstep(.47,.60,s)); c=mix(c,vec3(.38,.385,.42),smoothstep(.70,.80,s)*step(.5,b3));
        float fr=1.-abs(dot(normalize(vO),v))+(id-.5)*.16+.10*smoothstep(.6,1.,u), sd=dot(normalize(vO),rt), e=dot(normalize(vS),rt)*x, ok=smoothstep(.1,.4,vI.x);
        c*=uHairT; c=mix(c,uRimR*.86,smoothstep(.84,.90,fr)*smoothstep(.40,.62,e)*smoothstep(.4,.7,sd)*ok*.6); c=mix(c,uRimL,smoothstep(.80,.87,fr)*smoothstep(.30,.52,-e)*smoothstep(.4,.7,-sd)*ok*.65); o=vec4(c,1.); }` })); lk.frustumCulled = false; lk.visible = false; lk.renderOrder = 1;
  return { mesh, sm, lk, u: uniforms, n };
}
const smRT = new THREE.WebGLRenderTarget(1024, 1024, { depthTexture: new THREE.DepthTexture(1024, 1024, THREE.UnsignedIntType), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), smScene = new THREE.Scene(), smCam = new THREE.OrthographicCamera(-.19, .19, .19, -.19, .85, 1.65);
smCam.position.set(.55, .85, .75); smCam.lookAt(0, 0, 0); smCam.updateMatrixWorld(); smCam.updateProjectionMatrix(); U.uSM.value.multiplyMatrices(smCam.projectionMatrix, smCam.matrixWorldInverse); U.tSM.value = smRT.depthTexture;
let H2 = [];

/* ---------- smoothing: each frame is blended with the ones before it, so fine strands stop sparkling ---------- */
const flat = new THREE.Camera(), tri = new THREE.PlaneGeometry(2, 2), VS = `out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const pass = (frag, uniforms) => { const s = new THREE.Scene(), q = new THREE.Mesh(tri, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms, vertexShader: VS, fragmentShader: frag })); q.frustumCulled = false; s.add(q); return { s, u: uniforms }; };
const flatRT = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }), pics = [0, 1, 2, 3, 4].map(() => ({ hist: [flatRT(), flatRT()], dust: flatRT(), hi: 0, fresh: true, used: false }));   // [0] the lit picture, [1] the plain facts, [2] the painted one
const blend = pass(`uniform sampler2D tNew,tOld; uniform float uK; in vec2 vUv; out vec4 o; void main(){ vec4 n=texture(tNew,vUv); vec4 p=texture(tOld,vUv); o=mix(p,n,uK); if(!(o.r>=0.&&o.g>=0.&&o.b>=0.)) o=n; o=min(o,vec4(8.)); }`, { tNew: { value: rt.texture }, tOld: { value: null }, uK: { value: 1 } });

/* ---------- looks. tHead = the head (linear colour, alpha = how much background shows). A look turns a screen position into a colour (sRGB).
   To add one: write its function below, add it to pick() and to LOOKS, and add its icon and its words in index.html ---------- */
const LOOKS = ['real', 'ascii', 'comic', 'manga', 'paint', 'anime'], FACTS = [0, 0, 1, 4, 2, 3];   // which picture of the head a look is made from: 0 the lit one (tHead), 1 plain facts (tData), 2 hand-painted colours (tPaint), 3 drawn anime colours (tAnime), 4 pen and ink (tInk)
const GLYPHS = 32;
function atlas() {                                       // letters sorted by how much ink they carry, then four strokes for outlines
  const w = 40, h = 68, n = GLYPHS + 4, c = document.createElement('canvas'); c.width = w * n; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
  x.font = '600 58px "DejaVu Sans Mono","Roboto Mono",Menlo,Consolas,monospace'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff';
  const ink = ch => { x.clearRect(0, 0, w, h); x.fillText(ch, w / 2, h / 2 + 2); const d = x.getImageData(0, 0, w, h).data; let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s; };
  const set = [...` .\`:-,;=+~*/il!tcvsoaxzneuXVYUHDKAB8%#&@MW`].map(ch => [ch, ink(ch)]).sort((a, b) => a[1] - b[1]), top = set.at(-1)[1]; x.clearRect(0, 0, c.width, h);
  for (let i = 0; i < GLYPHS; i++) { const t = i / (GLYPHS - 1) * top; let b = set[0]; for (const s of set) if (Math.abs(s[1] - t) < Math.abs(b[1] - t)) b = s; x.save(); x.beginPath(); x.rect(i * w, 0, w, h); x.clip(); x.fillText(b[0], i * w + w / 2, h / 2 + 2); x.restore(); }
  ['|', '/', '-', '\\'].forEach((ch, k) => x.fillText(ch, (GLYPHS + k) * w + w / 2, h / 2 + 2));
  const t = new THREE.CanvasTexture(c); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.colorSpace = THREE.NoColorSpace; return t;
}
const show = pass(`precision highp float; uniform sampler2D tHead,tGlyph,tData; uniform highp sampler2D tDepth; uniform sampler2D tNear; uniform highp sampler2D tNearD; uniform vec4 uCut; uniform float uGust; uniform sampler2D tPaint,tBack,tAnime,tSky,tInk,tGloom; uniform vec2 uPar; uniform float uBar,uInk; uniform vec2 uNeck; uniform vec2 uRes,uAng; uniform float uT,uDpr,uK; uniform int uA,uB; in vec2 vUv; out vec4 o;
  vec3 srgb(vec3 c){ c=clamp(c,0.,1.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
  float luma(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
  float hash(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  vec4 at(vec2 px){ vec4 h=texture(tHead,px/uRes); float m=clamp(1.-h.a,0.,1.); return vec4(srgb(h.rgb/max(m,.02)),m); }
  vec4 area(vec2 px,float r){ vec4 s=vec4(0.); for(int i=0;i<4;i++){ vec4 q=at(px+vec2(i%2==0?-r:r,i<2?-r:r)); s+=vec4(q.rgb*q.a,q.a); } s/=4.; return vec4(s.rgb/max(s.a,.02),s.a); }
  // --- normal
  vec3 real(vec2 px){ vec4 h=texture(tHead,px/uRes); vec2 p=(px/uRes-vec2(.5,.56))*vec2(uRes.x/uRes.y,1.); float d=length(p*vec2(1.,.92))*mix(1.4,1.,smoothstep(.5,1.3,uRes.x/uRes.y)); vec3 bg=vec3(.0014,.0014,.0016)+vec3(.062,.063,.068)*exp(-d*d*8.5); return srgb(h.rgb+bg*h.a)+(hash(px)-.5)/255.; }
  // --- ASCII: one letter per cell, the brighter the more ink; outlines become strokes
  float white(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float tone(vec2 px,float r){ vec4 q=area(px,r); return q.a*(.10+.95*pow(luma(q.rgb),.85)); }
  vec2 cellSize(){ return uDpr*(uRes.x/uDpr<600.?vec2(3.5,6.2):vec2(5.,8.8)); }
  vec3 ascii(vec2 px,float lit){ vec2 cell=cellSize(), id=floor(px/cell), ce=(id+.5)*cell, f=(px-id*cell)/cell; float r=cell.x*.3;
    vec4 q=area(ce,r); float l0=luma(q.rgb), x0=tone(ce-vec2(cell.x,0.),r),x1=tone(ce+vec2(cell.x,0.),r),y0=tone(ce-vec2(0.,cell.y),r),y1=tone(ce+vec2(0.,cell.y),r);
    float m=q.a*(.10+.95*pow(l0,.85)), far=.25*(tone(ce+vec2(cell.y*2.2),r)+tone(ce-vec2(cell.y*2.2),r)+tone(ce+vec2(cell.y*2.2,-cell.y*2.2),r)+tone(ce+vec2(-cell.y*2.2,cell.y*2.2),r));
    float l=clamp((m-.42)*1.25+.44+.85*(m-far)*q.a,0.,1.)*q.a; l=max(l,.14*smoothstep(.1,.5,q.a)+.8*l0*q.a*(1.-smoothstep(.1,.3,l0)));      // contrast is raised around each spot, so eyes, nose and mouth stay readable
    vec2 g=vec2(x1-x0,y1-y0); float e=length(g), k=floor(l*float(${GLYPHS}-1)+.5), v=mix(.5,1.12,l);
    if(e>.62&&q.a>.15){ float an=atan(g.y,g.x*1.1)/3.14159; an=fract(an+1.)*4.; float s=mod(floor(an+.5),4.); s=s==1.?3.:s==3.?1.:s; k=float(${GLYPHS})+s; v=.95; }
    vec3 hue=q.rgb/max(l0,.06), col=mix(vec3(.95,.94,.91),hue*.78,.5*smoothstep(.1,.3,l0))*v; vec3 bg=vec3(.018,.018,.020)+q.rgb*q.a*.34; col*=1.+.9*lit;
    if(q.a<.05){ float n=hash(id*1.7+floor(uT*.5+hash(id)*9.)); k=n>.982?3.:0.; col=vec3(.24); float w=white(id+floor(uT*10.)*17.3); if(w<lit*.5){ k=floor(3.+w*40./max(lit,.1)); col=vec3(.16+.4*lit); } }
    float ink=texture(tGlyph,vec2((k+clamp(f.x,.02,.98))/float(${GLYPHS}+4),f.y)).a; return mix(bg,col,clamp(ink*1.25,0.,1.)); }
  // --- comic: a panel on white paper, flat colours, shade made of dots, lines drawn with ink
  float ht(vec2 px,float s,float ang,float v){ float c=cos(ang),n=sin(ang); vec2 g=mat2(c,n,-n,c)*px/s; return clamp((sqrt(max(v,0.))*.74-length(fract(g)-.5))*s+.5,0.,1.)*step(.004,v); }
  vec4 facts(vec2 px){ vec4 h=texture(tData,px/uRes); float m=clamp(1.-h.a,0.,1.); return vec4(h.rgb/max(m,.04),m); }
  float depth(vec2 px){ float d=texture(tDepth,px/uRes).r; return .5/(10.-9.95*d); }
  vec3 comic(vec2 px){
    const vec3 INK=vec3(.065,.05,.075), PAPER=vec3(.985,.98,.965); float u=uDpr; bool small=uRes.x/u<600.;
    float gut=(small?9.:16.)*u, e=min(min(px.x-gut,uRes.x-gut-px.x),min(px.y-gut,uRes.y-uBar*u-px.y));
    vec2 p=(px-vec2(.5,.47)*uRes)/min(uRes.x*1.25,uRes.y); float r=length(p), an=atan(p.y,p.x)/6.28319*22.+uT*.02, aw=max(fwidth(p.x)*22./6.28/max(r,.02),.004);
    vec3 col=mix(vec3(.10,.60,.86),vec3(.20,.69,.92),smoothstep(-aw,aw,abs(fract(an)-.5)-.25)); col=mix(col,PAPER,ht(px,(small?7.:9.)*u,.785,clamp((.60-r)*1.5,0.,.62)));
    col=mix(PAPER,col,smoothstep(-.5,.5,e-3.*u)); col=mix(col,INK,smoothstep(-.7,.7,e)*(1.-smoothstep(-.7,.7,e-3.*u)));
    float nk=1.-smoothstep(uNeck.y,uNeck.x,px.y), ik=uInk*(1.-smoothstep(0.,.35,nk)); vec4 q=facts(px); float out_=0., z=depth(px), zl=0.;
    for(int i=0;i<8;i++){ float a=float(i)*.7854; out_=max(out_,facts(px+vec2(cos(a),sin(a))*2.1*u).a); }
    col=mix(col,INK,smoothstep(.35,.6,out_)*ik);
    if(q.a>.02){
      float hb=q.b*q.a*2., hn=q.a*2.; for(int i=0;i<6;i++){ float a=float(i)*1.0472+.3; vec4 s=facts(px+vec2(cos(a),sin(a))*1.15*u); hb+=s.b*s.a; hn+=s.a; } vec3 c; float hair=smoothstep(.66,.76,hb/max(hn,.1));
      float t=q.r, w=1., gl=0., gw=0., ht_=0., hw=0.; for(int i=0;i<12;i++){ float a=float(i)*2.4, rr=sqrt((float(i)+.5)/12.); vec2 o=vec2(cos(a),sin(a)); vec4 s=facts(px+o*rr*5.*u); float k=s.a*(1.-smoothstep(.1,.2,abs(s.b-.5))); t+=s.r*k; w+=k; s=facts(px+o*rr*7.*u); k=s.a*(1.-smoothstep(.1,.2,abs(s.b-.5)))*step(s.g,.495); gl+=s.g*2.*k; gw+=k; s=facts(px+o*rr*vec2(1.6,3.4)*u); k=s.a*smoothstep(.7,.8,s.b); ht_+=s.r*k; hw+=k; }
      // skin
      t/=w; float d=q.g<.495?q.g*2.:q.g*2.-1.; bool lip=q.g>.495; float shade_=max(1.-smoothstep(.295,.31,t),ht(px,(small?4.2:5.)*u,.6,clamp((.50-t)/.20,0.,1.)*.62));
      vec3 lo=lip?vec3(.50,.16,.14):vec3(.68,.375,.21), hi=lip?vec3(.79,.35,.30):vec3(.935,.67,.46); c=mix(hi,lo,shade_); if(!lip) c=mix(c,vec3(.98,.775,.585),smoothstep(.655,.665,t)); c=mix(c,vec3(.36,.16,.10),1.-smoothstep(.15,.165,t));
      float av=gl/max(gw,.5); float ink=max(smoothstep(.17,.27,av-d)*step(.5,gw)*(lip?0.:1.),1.-smoothstep(.22,.30,d));
      // eye
      if(q.b<.25){ ink=0.; c=q.r>.93?vec3(1.):mix(vec3(.10,.055,.04),vec3(.985,.97,.95),smoothstep(.40,.46,q.r)); }
      // lines where the surface steps back
      for(int i=0;i<4;i++){ float a=float(i)*.7854; vec2 o=vec2(cos(a),sin(a))*1.5*u; zl=max(zl,min(depth(px+o),z+.05)+min(depth(px-o),z+.05)-2.*z); } ink=max(ink,smoothstep(.0045,.0075,zl));
      c=mix(c,INK,ink*ik);
      // hair: black, with the shine in blue
      float s=ht_/max(hw,.5); vec3 hc=mix(INK,vec3(.13,.21,.47),smoothstep(.40,.44,s)); hc=mix(hc,vec3(.40,.60,.90),smoothstep(.70,.74,s)); c=mix(c,hc,hair); c=mix(c,vec3(.13,.21,.47),smoothstep(.0045,.0075,zl)*step(.98,q.g)*hair);      // the shirt (marked by g=1): its collar and panel edges drawn in the blue of the shine
      col=mix(col,c,smoothstep(.35,.6,q.a)*max(hair,nk<=0.?1.:ht(px,(small?5.:6.5)*u,.785,(1.-nk)*1.02))); }
    return col; }
  // --- manga: a dark page in pen and ink. The head is drawn with strokes (tInk) before a night of scratched clouds, a pale moon and a field of swords (tGloom, made once); a slanted cut-in shows the eyes close up
  float vn(vec2 p);
  vec4 fact(sampler2D t,vec2 uv){ vec4 h=texture(t,uv); float m=clamp(1.-h.a,0.,1.); return vec4(h.rgb/max(m,.04),m); }
  vec3 manga(vec2 px){
    const vec3 INK=vec3(.03),PAPER=vec3(.985); float u=uDpr; bool small=uRes.x/u<600.; float gut=(small?9.:16.)*u, e=min(min(px.x-gut,uRes.x-gut-px.x),min(px.y-gut,uRes.y-uBar*u-px.y)); vec2 uv=px/uRes; vec2 gv=(uv-.5)*.94+.5+uPar; vec3 col=mix(INK,PAPER,texture(tGloom,gv).a); float strip=small?1e4:px.x-uRes.x*.235-(px.y-uRes.y*.5)*.10;
    float Mt=(uNeck.x-uNeck.y)/.046, yw=-uPar.x/.022; vec2 m=vec2((px.x-.5*uRes.x)/Mt,(px.y-uNeck.y)/Mt-.128); float nx=m.x+sin(yw)*.058, ax=abs(nx), aa=.7*u/Mt, nk=1., bk=smoothstep(.15,-.35,cos(yw)), out_=0., halo=0.;
    vec4 q=fact(tInk,uv); float z=depth(px), zl=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 d=vec2(cos(a),sin(a)); out_=max(out_,fact(tInk,(px+d*1.8*u)/uRes).a); halo=max(halo,fact(tInk,(px+d*4.6*u)/uRes).a); if(i<4) zl=max(zl,min(depth(px+d*1.4*u),z+.05)+min(depth(px-d*1.4*u),z+.05)-2.*z); }
    col=mix(col,PAPER,smoothstep(.35,.6,halo)*nk*uInk); col=mix(col,INK,smoothstep(.35,.6,out_)*nk*uInk); vec3 f=mix(vec3(luma(q.rgb)),INK,smoothstep(.0045,.0075,zl)*uInk*step(.5,q.a)); col=mix(col,f,smoothstep(.2,.6,q.a)*nk);
    // sparks of ash on the wind
    for(int l=0;l<2;l++){ float s=(l==0?90.:150.)*u; vec2 g=px/s+vec2(-uT*(.12+.07*float(l))-uGust*.3*sin(uT*.7),-uT*(.10+.05*float(l)))+float(l)*9.3; vec2 id=floor(g); float r=white(id), r2=white(id+3.9); if(r<.80) continue; vec2 c=fract(g)-.5-.3*vec2(sin(uT*.8+r*40.),cos(uT*.6+r2*30.)); float ee=length(c*vec2(1.,1.8))*s/u; col=mix(col,INK,(1.-smoothstep(.8+r2,1.6+r2,ee))*(1.-smoothstep(.2,.5,halo))); }
    if(!small){ if(strip<0.) col=texture(tGloom,gv).rgb; float ab=abs(strip+6.*u); e=min(e,ab-6.*u); } col=mix(PAPER,col,smoothstep(-.5,.5,e-3.*u)); col=mix(col,INK,smoothstep(-.7,.7,e)*(1.-smoothstep(-.7,.7,e-3.*u)));
    vec2 c=px-uCut.xy; c.y-=c.x*.07; c.x+=c.y*.22; float k=max(abs(c.x)-uCut.z,abs(c.y)-uCut.w); // the cut-in
    if(k<9.*u){ if(k>3.*u) col=PAPER; else if(k>0.) col=INK; else { vec2 R=vec2(textureSize(tNear,0)), p=px-uCut.xy+.5*R; vec4 w=fact(tNear,p/R); float o2=0.; for(int i=0;i<8;i++){ float a=float(i)*.7854; o2=max(o2,fact(tNear,(p+vec2(cos(a),sin(a))*2.2*u)/R).a); } col=mix(INK,vec3(luma(w.rgb)),smoothstep(.2,.6,w.a)); } }
    return col; }
  // --- painted: the head in dabs of colour, in front of a painted backdrop (tBack, made once) with haze, beams and sparks
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(white(i),white(i+vec2(1,0)),f.x),mix(white(i+vec2(0,1)),white(i+vec2(1,1)),f.x),f.y); }
  float fb(vec2 p){ return vn(p)*.5+vn(p*2.1+7.)*.3+vn(p*4.3+3.)*.2; }
  uniform vec3 uBeam,uRimR,uRimL,uHairT; uniform float uMood,uDim;
  vec3 paint(vec2 px){
    float u=uDpr, T=floor(uT*12.)/12.; vec2 uv=px/uRes, p=(px-.5*uRes)/uRes.y; float asp=uRes.x/uRes.y; vec4 B=texture(tBack,(uv-.5)*.94+.5+uPar); vec3 c=B.rgb*(1.+(B.a-.5)*.07); float clear=1.;      // what moves in the picture besides the head is drawn 12 times a second
    vec2 O=vec2(-.16,.78), d=p-O; float an=atan(d.x,-d.y), beam=smoothstep(.50,.80,vn(vec2(an*9.+3.,T*.05))*.65+vn(vec2(an*23.,T*.07+9.))*.35)*(1.-smoothstep(.3,1.5,length(d))); c+=uBeam*beam*.13;
    float sm=fb(p*vec2(1.7,2.8)+vec2(T*.030,-T*.022)+.25*fb(p*5.-T*.03)); c=mix(c,uBeam*.6,smoothstep(.52,.56,sm)*.07+smoothstep(.62,.65,sm)*.07);
    float Mt=(uNeck.x-uNeck.y)/.046, yw=-uPar.x/.022; vec2 m=vec2((px.x-.5*uRes.x)/Mt,(px.y-uNeck.y)/Mt-.128); float nx=m.x+sin(yw)*.058, ax=abs(nx), wv=(vn(m*vec2(60.,90.))-.5)*.006;      // m: metres, as in the head's own space
    vec4 q=texture(tPaint,uv); if(uMood==2.){ vec2 sh=vec2(1.5*u/uRes.x,0.); vec4 l=texture(tPaint,uv-sh), r_=texture(tPaint,uv+sh); q.r=r_.r; q.b=l.b; } if(q.a<.995){ float nk=1.; c=c*mix(1.,q.a,nk)+q.rgb*nk; clear=mix(1.,q.a,nk); }
    float s2=fb(p*vec2(2.1,3.4)+vec2(-T*.05,T*.012)+7.), low=smoothstep(-.22,-.50,p.y)*mix(1.,.12,(1.-q.a)*smoothstep(-.135,-.11,m.y)); c=mix(c,(uBeam*.06+.012),smoothstep(.62,.68,s2+low*.36)*low*mix(.45,.85,clear)); 
    c+=uBeam*beam*.04;
    for(int l=0;l<2;l++){ float s=(l==0?64.:108.)*u; vec2 g=px/s+vec2(-T*(.10+.06*float(l))-uGust*.25*sin(T*.8+float(l)),-T*(.20-.05*float(l)))+float(l)*17.3; vec2 id=floor(g); float r=white(id), r2=white(id+9.1); vec2 f=fract(g)-.5-.34*vec2(sin(T*.7+r*40.),cos(T*.6+r2*40.)); float e=length(f*vec2(1.,.7))*s/u, R=.9+1.5*r2; c+=clear*mix(vec3(1.,.62,.26),uBeam,step(.5,r2))*.6*step(.86,r)*(.5+.5*sin(T*1.7+r*60.))*(1.-smoothstep(R-.7,R+.7,e)+.20*exp(-e*e/(R*R*9.))); }
    c*=1.-.50*smoothstep(.40,1.10,length(p*vec2(.95/max(asp,.8),1.1)*1.25)); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.06); return clamp(c*uDim,0.,1.)+(hash(px)-.5)/255.; }
  // --- anime: a summer sky behind, flat colours, thin dark lines, petals in the wind
  vec4 drawn(vec2 px){ vec4 h=texture(tAnime,px/uRes); float m=clamp(1.-h.a,0.,1.); return vec4(h.rgb/max(m,.04),m); }
  vec3 anime(vec2 px){
    const vec3 INK=vec3(.105,.075,.135); float u=uDpr, T=floor(uT*12.)/12.; vec2 uv=px/uRes; vec3 c=texture(tSky,(uv-.5)*.93+.5+uPar+vec2(.012*sin(uT*.05),0.)).rgb;
    float Mt=(uNeck.x-uNeck.y)/.046, yw=-uPar.x/.022; vec2 m=vec2((px.x-.5*uRes.x)/Mt,(px.y-uNeck.y)/Mt-.128); float nx=m.x+sin(yw)*.058, ax=abs(nx), lw=1.1*u/Mt, aa=.7*u/Mt;
    vec4 q=drawn(px); float out_=0., in_=0., z=depth(px); for(int i=0;i<8;i++){ float a=float(i)*.7854; vec2 d=vec2(cos(a),sin(a)); out_=max(out_,drawn(px+d*1.7*u).a); if(i%2==0) in_=max(in_,smoothstep(.010,.018,depth(px+d*1.1*u)-z)); }
    float nk=1.; c=mix(c,INK,smoothstep(.3,.7,out_)*nk); c=mix(c,q.rgb,q.a*nk); c=mix(c,INK,in_*q.a*nk*.75); float head=out_*nk;
    for(int l=0;l<2;l++){ float s=(l==0?150.:230.)*u; vec2 g=px/s+vec2(-uT*(.16+.07*float(l))-uGust*.35*sin(uT*.6),uT*(.13+.03*float(l)))+float(l)*7.7; vec2 id=floor(g); float r=white(id), r2=white(id+4.7); if(r<.62) continue; vec2 f=fract(g)-.5-.30*vec2(sin(uT*.6+r*30.),cos(uT*.5+r2*30.)); float an=uT*(.5+r2)+r*20.; f=mat2(cos(an),-sin(an),sin(an),cos(an))*f*s/u; f.y/=.35+.65*abs(sin(uT*.9+r2*20.)); float R=l==0?5.:9., e=length(vec2(f.x,f.y*1.6+abs(f.x)*abs(f.x)/R*.25))-R+smoothstep(R*.4,R,f.x)*R*.4*smoothstep(R*.35,0.,abs(f.y)); c=mix(c,mix(vec3(1.,.80,.86),vec3(.97,.66,.77),step(0.,f.y)),smoothstep(.7,-.7,e)*(1.-head)); }
    c+=vec3(1.,.95,.8)*.16*exp(-3.2*length((uv-vec2(.0,1.))*vec2(.8*uRes.x/uRes.y,1.))); return clamp(c,0.,1.)+(hash(px)-.5)/255.; }
  vec3 pick(int k,vec2 px){ return k==1?ascii(px,0.):k==2?comic(px):k==3?manga(px):k==4?paint(px):k==5?anime(px):real(px); }
  void main(){ vec2 px=gl_FragCoord.xy; float m=1., edge=0., lit=-1., band=0.; vec3 c;
    if(uK<1.&&uA!=uB){
      float T=dot(abs(uAng),uRes);
      if(uA==4||uB==4){                                   // to or from the painted look the line is the ragged edge of a wide brush
        vec2 ax=normalize(uAng), q=px/uRes.y, f=vec2(dot(q,vec2(-ax.y,ax.x)),dot(q,ax)); float t=dot(px-.5*uRes,uAng)/T+.5, id=floor(f.x*9.+.35*sin(f.y*3.)), j=.10*white(vec2(id,3.))+.075*vn(vec2(f.x*70.,f.y*1.6+id))+.035*vn(vec2(f.x*300.,f.y*5.)), k=mix(-.03,1.24,uK)-t-j, w=1.3/uRes.y;
        m=clamp((k+w)/(2.*w),0.,1.); edge=m*(1.-smoothstep(0.,.022,k))*.9; band=vn(vec2(f.x*300.,f.y*9.)); }
      else if(uA>=2||uB>=2){                              // to or from the drawn looks the line is made of dots that grow until they close
        float s=15.*uDpr; mat2 M=mat2(.7071,.7071,-.7071,.7071); vec2 g=M*px/s, f=fract(g)-.5, ce=transpose(M)*(floor(g)+.5)*s; float t=dot(ce-.5*uRes,uAng)/T+.5, B=.22, v=clamp((mix(-.03,1.03+B,uK)-t)/B,0.,1.); m=v<=0.?0.:v>=1.?1.:clamp((v*.76-length(f))*s+.5,0.,1.); }
      else {                                              // else the change crosses the screen on a slant: ahead of the line the old look, behind it the new one, and bright letters on the line
        vec2 cell=cellSize(), id=floor(px/cell); float t=dot((id+.5)*cell-.5*uRes,uAng)/T+.5, j=white(id), B=.15, s=mix(-.04,1.04+B,uK)-t+(j-.5)*.035; m=s<0.?0.:1.;
        if(s>=0.&&s<=B){ lit=exp(-s*s/.0022); if(uB==0){ if(white(id+31.)<(s/B-.25)/.75) lit=-1.; } else m=smoothstep(0.,.02,s); } }
    }
    vec3 ca=vec3(0.), cb=vec3(0.); if(m<1.) ca=pick(uA,px); if(lit>=0.) cb=ascii(px,lit); else if(m>0.) cb=pick(uB,px);
    c=mix(ca,cb,m); c=mix(c,vec3(.10,.07,.13)+.10*band,edge);
    o=vec4(c,1.); }`, { tHead: { value: null }, tData: { value: null }, tDepth: { value: rt2.depthTexture }, uBar: { value: 70 }, uInk: { value: 1 }, tNear: { value: null }, tNearD: { value: null }, uCut: { value: new THREE.Vector4(0, 0, 1, 1) }, uGust: { value: 0 }, tPaint: { value: null }, tBack: { value: null }, tAnime: { value: null }, tSky: { value: null }, tInk: { value: null }, tGloom: { value: null }, uPar: { value: new THREE.Vector2() }, uNeck: { value: new THREE.Vector2(0, -1) }, tGlyph: { value: atlas() }, uRes: U.uRes, uT: U.uT, uDpr: { value: 1 }, uAng: { value: new THREE.Vector2(1, 0) }, uK: { value: 1 }, uA: { value: 0 }, uB: { value: 0 }, uBeam: { value: new THREE.Vector3(.5, .8, .66) }, uRimR: U.uRimR, uRimL: U.uRimL, uHairT: U.uHairT, uMood: { value: 0 }, uDim: { value: 1 } });
/* the night for the manga look: a moon in clouds of pen strokes, towers far off, and swords left standing on a hill. Made once per window size */
const gloomRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }); show.u.tGloom.value = gloomRT.texture; let gloomOld = true;
const gloom = pass(`precision highp float; uniform vec2 uRes; uniform float uDpr; in vec2 vUv; out vec4 o;
  float white(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(white(i),white(i+vec2(1,0)),f.x),mix(white(i+vec2(0,1)),white(i+vec2(1,1)),f.x),f.y); }
  float fb(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+7.1; a*=.5; } return s; }
  float tri(float s,float w,float a){ float x=1.-abs(fract(s)-.5)*2.; return smoothstep(.02,.14,w)*smoothstep(1.-w-a,1.-w+a,1.-x); }
  /* a sword stuck in the ground at b: blade, guard, grip */
  float sword(vec2 p,vec2 b,float an,float h){ p-=b; p=mat2(cos(an),-sin(an),sin(an),cos(an))*p; float w=h*.034, d=max(abs(p.x)-w,max(-p.y-.05,p.y-h)); d=min(d,max(abs(p.x)-h*.13,abs(p.y-h)-h*.020)); d=min(d,max(abs(p.x)-h*.018,max(h-p.y,p.y-h*1.24))); return min(d,length(p-vec2(0.,h*1.25))-h*.032); }
  void main(){ float px=1./uRes.y; vec2 q=gl_FragCoord.xy, p=(q-.5*uRes)*px; float asp=uRes.x/uRes.y, k=min(asp/1.4,1.); vec2 M=vec2(.30*k,.20+.06*(1.-k)); vec2 d=p-M; float r=length(d), R=.21, ink;
    float mn=smoothstep(R+.004,R-.004,r), gl=exp(-max(r-R,0.)*7.); vec2 w=p*vec2(1.,1.25)+.30*vec2(fb(p*2.6+3.)-.5,fb(p*2.6+31.)-.5); float c1=fb(w*3.+11.), c2=fb(w*7.+vec2(c1*2.,3.)), sm=c1*.62+c2*.38, lit=fb((w+vec2(-.025,-.03))*3.+11.)*.62+c2*.38;
    float v=clamp(.69+(sm-.5)*2.6+(sm-lit)*3.2-.75*gl+.25*smoothstep(.3,.9,r),0.,1.); float veil=smoothstep(.50,.66,sm+.12*smoothstep(.05,-.18,d.y)); v=mix(v,max(veil*.85,.05+.35*smoothstep(.52,.64,fb(d*8.+4.))),mn); v=clamp(v-.30*smoothstep(-.12,-.34,p.y),0.,1.);
    vec2 pq=q/uDpr; float u2=uDpr*px, grain=white(floor(pq*1.4)); v=smoothstep(.08,.92,v); float gr0=step(grain,v); ink=mix(v*v,gr0,.35);
    for(int l=0;l<3;l++){ float an=l==0?1.05:l==1?1.15:.45; vec2 ax=vec2(cos(an),sin(an)), nn=vec2(-ax.y,ax.x); float s=dot(p,nn)/(2.6*u2), id=floor(s), hh=white(vec2(id,float(l)*7.+1.)), f=fract(dot(p,ax)/(u2*(26.+60.*hh))+hh*9.), t=smoothstep(0.,.35,f)*smoothstep(1.,.6,f); vec2 cs=ax*dot(p,ax)+nn*(id+.5)*2.6*u2; float vv=clamp(.80+(fb(cs*vec2(1.,1.25)*3.+11.)-.5)*2.-.75*gl,0.,1.); float wd=t*clamp((vv-.30-.15*float(l))*1.5,0.,.95)*step(.35,hh)*(1.-mn*.8), x=abs(fract(s)-.5)*2.; ink=max(ink,smoothstep(wd+.3,wd-.3,x)*step(.05,wd)*.92); }
    { float an=1.10; vec2 ax=vec2(cos(an),sin(an)), nn=vec2(-ax.y,ax.x); float s=dot(p,nn)/(4.2*u2), id=floor(s), hh=white(vec2(id,77.)), f=fract(dot(p,ax)/(u2*(60.+150.*hh))+hh*9.), t=smoothstep(0.,.5,f)*smoothstep(1.,.85,f)*step(.62,hh)*step(.3,white(vec2(id,floor(dot(p,ax)/(u2*(60.+150.*hh))+hh*9.)))), x=abs(fract(s)-.5)*2.; ink=min(ink,1.-smoothstep(t*.30+.2,t*.30-.2,x)*step(.1,t)*smoothstep(.45,.8,v)*.95); }
    float sp=4.2*uDpr*px;
    float hill=-.335+.05*sin(p.x*2.1+.6)+.035*fb(vec2(p.x*5.,3.))+.016*vn(vec2(p.x*140.,1.))*vn(vec2(p.x*30.,5.)); float sw=9.; for(int i=0;i<16;i++){ float a=white(vec2(float(i),21.)), b=white(vec2(float(i),27.)), x=(float(i)/15.-.5)*2.0*max(k,.5)+(a-.5)*.09; float by=-.335+.05*sin(x*2.1+.6)+.02; sw=min(sw,sword(p,vec2(x,by),(b-.5)*.75,.10+.11*a)); }
    ink=mix(ink,0.,smoothstep(2.6*uDpr*px,1.6*uDpr*px,min(sw,p.y-hill))); float sol=max(smoothstep(px,-px,sw),smoothstep(px,-px,p.y-hill)); vec2 gq=vec2(p.x+.25*p.y,p.y); float gi=floor(gq.x/(2.0*uDpr*px)), gh=white(vec2(gi,floor(p.y*40.+white(vec2(gi,4.))))), gf=fract(p.y*40.+white(vec2(gi,4.))), gx=abs(fract(gq.x/(2.0*uDpr*px))-.5)*2.; float gr=smoothstep(.85*(1.-gf)+.2,.85*(1.-gf)-.2,gx)*step(1.-clamp((fb(p*vec2(4.,12.))-.40)*2.6,0.,.75),gh)*step(p.y,hill-.006); ink=mix(ink,1.-gr,sol);
    float i2=0.; { vec2 cp=(p-vec2(.02,.10))*vec2(1./(asp<1.?.40:max(asp*.62,.62)),1.25); float edge=smoothstep(.36,.92,length(cp)), s2=fb((p+.22*vec2(fb(p*3.+50.)-.5,fb(p*3.+70.)-.5))*2.6+21.); float v2=clamp(edge*1.15+(s2-.5)*2.7*smoothstep(.15,.6,length(cp))-.12+.5*smoothstep(-.20,-.48,p.y),0.,1.); v2=smoothstep(.22,.95,v2); i2=mix(v2*v2,step(grain,v2),.35);
      for(int l=0;l<2;l++){ float an=l==0?.95:-.62; vec2 ax=vec2(cos(an),sin(an)), nn=vec2(-ax.y,ax.x); float s=dot(p,nn)/(2.8*u2), id=floor(s), hh=white(vec2(id,float(l)*5.+41.)), f=fract(dot(p,ax)/(u2*(24.+50.*hh))+hh*9.), t=smoothstep(0.,.35,f)*smoothstep(1.,.6,f), wd=t*clamp((v2-.10-.30*float(l))*1.6,0.,.95)*step(.3,hh), x=abs(fract(s)-.5)*2.; i2=max(i2,smoothstep(wd+.3,wd-.3,x)*step(.05,wd)*.92); }
      for(int i=0;i<26;i++){ float a=white(vec2(float(i),91.)), b=white(vec2(float(i),95.)), sz=.0015+.008*pow(white(vec2(float(i),99.)),3.); vec2 dd=p-vec2((a-.5)*asp,(b-.5)); i2=max(i2,smoothstep(px,-px,length(dd+(vec2(vn(dd*300.),vn(dd*300.+9.))-.5)*sz)-sz)); } }
    o=vec4(mix(vec3(.985),vec3(.03),clamp(ink,0.,1.)),1.-clamp(i2,0.,1.)); }`, { uRes: U.uRes, uDpr: show.u.uDpr });
/* the sky for the anime look: deep blue above, pale below, banks of piled-up clouds, far hills and a power line. Made once per window size */
const skyRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }); show.u.tSky.value = skyRT.texture; let skyOld = true;
const sky = pass(`precision highp float; uniform vec2 uRes; in vec2 vUv; out vec4 o;
  float white(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(white(i),white(i+vec2(1,0)),f.x),mix(white(i+vec2(0,1)),white(i+vec2(1,1)),f.x),f.y); }
  float near(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,r=b-a; return length(q-r*clamp(dot(q,r)/dot(r,r),0.,1.)); }
  void main(){ float asp=uRes.x/uRes.y, px=1./uRes.y; vec2 p=(vUv-.5)*vec2(asp,1.); float h=vUv.y;
    vec3 c=mix(vec3(.66,.87,.97),vec3(.27,.60,.92),smoothstep(.15,.62,h)); c=mix(c,vec3(.10,.33,.74),smoothstep(.55,1.05,h));
    float wi=smoothstep(.60,.72,vn(vec2(p.x*2.+p.y*3.,p.y*16.)+5.)*.6+vn(vec2(p.x*7.,p.y*30.))*.4)*smoothstep(.62,.80,h); c=mix(c,vec3(.80,.91,1.),wi*.45);
    vec2 w=p+(vec2(vn(p*26.),vn(p*26.+40.))-.5)*.018+(vec2(vn(p*70.),vn(p*70.+9.))-.5)*.007;
    for(int l=0;l<3;l++){ float fl=float(l), base=l==0?-.10:l==1?-.20:-.33; vec3 lit=l==0?vec3(.86,.94,1.):vec3(1.,.995,.985), sh=l==0?vec3(.66,.83,.97):vec3(.62,.77,.95);
      for(int i=0;i<40;i++){ float a=white(vec2(float(i),fl*7.+1.)), b=white(vec2(float(i),fl*7.+2.)), r=white(vec2(float(i),fl*7.+3.)); float x=(a*2.-1.)*max(asp*.62,.62), tower=l==1?(.40*exp(-pow((x+.55)/.24,2.))+.34*exp(-pow((x-.60)/.17,2.))):l==0?.30*exp(-pow((x-.20)/.40,2.)):.06;
        float y=base+tower*(1.-.5*a*0.-float(i)/40.)*(.55+.45*white(vec2(floor(x*5.),3.)))+.05*b, R=(l==0?.055:.075)+.05*r; vec2 d=w-vec2(x,y); float e=length(d*vec2(.9,1.))-R; float al=max(smoothstep(px,-px,e),0.); float li=dot(d,vec2(-.55,.83))/R; vec3 k=mix(sh,lit,smoothstep(-.02,.08,li)); k=mix(k,mix(sh,vec3(.80,.89,.98),.6),smoothstep(-.40,-.30,li)*(1.-smoothstep(-.02,.08,li))); c=mix(c,k,al); } 
      c=mix(c,l==0?vec3(.80,.91,.99):vec3(.74,.86,.97),smoothstep(base,base-.16,w.y)*.85); }
    float hill=-.335+.05*vn(vec2(p.x*2.2+3.,1.))+.012*vn(vec2(p.x*14.,2.)); c=mix(c,mix(vec3(.36,.62,.74),vec3(.55,.78,.86),smoothstep(0.,-.10,p.y-hill)),smoothstep(px,-px,p.y-hill));
    float hb=-.395+.06*vn(vec2(p.x*3.1+9.,4.))+.018*vn(vec2(p.x*22.,6.)); float lf=vn(p*90.); c=mix(c,mix(vec3(.16,.42,.36),vec3(.30,.60,.42),step(.5,lf)*smoothstep(-.09,0.,p.y-hb)),smoothstep(px,-px,p.y-hb));
    float X=.36*asp; vec3 pole=vec3(.20,.27,.40); float q=min(abs(p.x-X)-.0055,max(abs(p.y-.20)-.004,abs(p.x-X)-.055)); q=min(q,max(abs(p.y-.16)-.004,abs(p.x-X)-.045)); if(p.y>.235) q=1.; for(int i=0;i<4;i++){ float s=i<2?.204:.164, ox=(float(i%2)*2.-1.)*(i<2?.05:.04); float t=p.x-(X+ox); float yl=s+(t<0.?t*t*.10+t*-.03*float(i+1)*.4:t*t*.16+t*.06); q=min(q,abs(p.y-yl)-.0011); } c=mix(c,pole,smoothstep(px,-px,q)*.9);
    o=vec4(c,1.); }`, { uRes: U.uRes });
/* the painted backdrop: strokes of three sizes, each in the colour the scene has at its middle. Made once per window size */
const backRT = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }); show.u.tBack.value = backRT.texture; let backOld = true;
const backdrop = pass(`precision highp float; uniform vec2 uRes; uniform float uMood; in vec2 vUv; out vec4 o;
  float white(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(white(i),white(i+vec2(1,0)),f.x),mix(white(i+vec2(0,1)),white(i+vec2(1,1)),f.x),f.y); }
  float box(vec2 p,vec2 c,vec2 h){ vec2 d=abs(p-c)-h; return step(max(d.x,d.y),0.); }
  float near(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,r=b-a; return length(q-r*clamp(dot(q,r)/dot(r,r),0.,1.)); }
  /* a deep street between towers: a pale haze at the far end, four rows of fronts with ledges and arched windows, each nearer and darker, a bridge, pipes, cables and two lamps */
  vec3 street(vec2 p){ float asp=uRes.x/uRes.y, k=clamp(asp/1.6,.42,1.), E=.5*asp; p+=(vec2(vn(p*38.),vn(p*38.+60.))-.5)*.004; vec2 G=vec2(.05*k,.09), a=(p-G)/vec2(mix(.75,1.,k),1.); float r=length(a*vec2(1.,.70));
    vec3 far=mix(vec3(.80,.88,.64),vec3(.36,.60,.50),smoothstep(0.,.36,r)); far=mix(far,vec3(.105,.215,.215),smoothstep(.26,.95,r)); vec3 c=far;
    for(int i=0;i<2;i++){ float x=p.x*(i==0?11.:7.)/k+float(i)*5.3, id=floor(x), xx=fract(x), h=white(vec2(id,40.+float(i))), top=mix(.22,.10,float(i))+.20*h-(h>.5?abs(xx-.5)*.16:.05*step(.7,xx))+.05*step(abs(xx-.5),.04)*step(.5,h); c=mix(c,mix(far,vec3(.13,.27,.26),.34+.22*float(i)),step(p.y,top)*step(.12,fract(x*.5+.06)+h*.3)); }
    for(int i=0;i<4;i++){ float t=float(i)/3., gap=mix(.17,.60,pow(t,1.1))*k, sd=p.x<G.x?-1.:1., x=abs(p.x-G.x*(1.-t)), W=mix(.085,.20,t)*mix(.8,1.,k), n=floor((x-gap)/W), xx=fract((x-gap)/W), h=white(vec2(n+float(i)*17.,sd*3.+float(i)*5.)), top=mix(.20,.70,t)+(h-.5)*.22+n*.08;
      top-=h>.6?abs(xx-.5)*.18:h>.3?.09*(1.-sqrt(max(1.-pow(xx*2.-1.,2.),0.))):step(.6,xx)*.05; float m=step(gap,x)*step(p.y,top);
      vec3 col=mix(vec3(.205,.365,.330),vec3(.030,.048,.058),pow(t,.60))*(.86+.28*h); col=mix(col,far,.22*(1.-t)); vec3 lit=mix(vec3(.62,.82,.62),vec3(.20,.34,.31),t);
      float fh=mix(.075,.165,t), fy=p.y/fh+h*7., fi=floor(fy), ff=fract(fy); col*=.84+.16*smoothstep(.0,1.,xx); col=mix(col,col*.62,step(.10,ff)*step(ff,.18)); col=mix(col,mix(col,lit,.40-.18*t),step(ff,.10));                     /* ledges: light on top, shade under */
      col=mix(col,col*.72,step(.93,xx)); col=mix(col,mix(col,lit,.55),step(xx,.07)*step(n,.5));
      float nW=i<2?2.:3., wx=fract(xx*nW)-.5, ww=W/nW, hy=(ff-.66)*fh, wm=step(abs(wx),.24)*step(.30,ff)*step(ff,.66)+step(length(vec2(wx*ww,max(hy,0.))),.24*ww)*step(.66,ff); wm=min(wm,1.)*step(.5,fract(h*13.+fi*.37)+.3); float on=step(.80,white(vec2(floor(xx*nW)+n*7.+sd*13.,fi+float(i)*31.)));
      col=mix(col,col*.50,wm); if(i<3) col=mix(col,mix(vec3(.95,.58,.22),vec3(1.,.82,.48),smoothstep(.75,.30,ff)),wm*on*mix(.55,.85,t)*(1.-.5*step(abs(wx),.03))); c=mix(c,col,m); c=mix(c,far,.10*m*(1.-t)*smoothstep(.1,-.4,p.y));
      if(i==1){ float y=p.y+.135, d=step(abs(y),.013), rl=step(abs(y-.050),.0028)+step(abs(fract(p.x/k*26.)-.5),.06)*step(0.,y)*step(y,.050), ar=step(y,-.012)*step(1.,length((p-vec2(0.,-.40))/vec2(.40*k,.235)))*step(-.33,p.y); c=mix(c,vec3(.085,.150,.148),clamp(d+rl+ar,0.,1.)); c=mix(c,vec3(.36,.52,.42),step(abs(y-.011),.0025)); } }
    float q=E-abs(p.x), side=step(p.x,0.); c=mix(c,vec3(.020,.030,.038),step(q,.10*k)); for(int j=0;j<2;j++){ float px=q-(j==0?.115:.165)*k*(j==1?1.2:1.), w=(j==0?.020:.011)*k; float m=step(abs(px),w); c=mix(c,mix(vec3(.026,.036,.044),vec3(.13,.19,.18),smoothstep(-.2,-.6,px/w)*.7),m); float y=fract(p.y*2.6+.3*float(j)+.2*side); c=mix(c,vec3(.055,.075,.080),step(abs(px),w*1.35)*step(abs(y-.5),.035)); }
    c=mix(c,vec3(.030,.048,.052),step(abs(p.y-(.40-.22*k+.50*pow(abs(p.x/k+.18),2.)-.02)),.0024)); c=mix(c,vec3(.030,.048,.052),step(abs(p.y-(.30+.26*pow(abs(p.x/k-.35),2.))),.0018));
    vec2 L1=vec2(-min(.50,E-.20)*1.,.06), L2=vec2(min(.56,E-.16),-.10); if(asp<.8){ L1=vec2(-E+.05,.30); L2=vec2(E-.045,.22); } float d1=length((p-L1)*vec2(1.15,1.)), d2=length((p-L2)*vec2(1.15,1.)); c+=vec3(1.,.50,.18)*(.36*exp(-d1*7.5)+.22*exp(-d2*9.))*mix(.6,1.,k);
    c=mix(c,vec3(.025,.030,.034),step(near(p,L1+vec2(0.,.045),L1+vec2(-.2,.055)),.0035)+step(near(p,L1+vec2(0.,.02),L1+vec2(0.,.045)),.002)+step(near(p,L2+vec2(0.,.035),L2+vec2(.2,.04)),.003)+step(near(p,L2+vec2(0.,.015),L2+vec2(0.,.035)),.002)); c=mix(c,vec3(1.,.86,.55),min(smoothstep(.021,.017,d1)+smoothstep(.015,.012,d2),1.));
    c+=vec3(.30,.05,.16)*exp(-length((p-vec2(.40*k,-.40))*vec2(1.,1.5))*5.)*.4;
    return c; }
  float soft(vec2 p,vec2 c,vec2 h,float b){ vec2 d=abs(p-c)-h; return smoothstep(b,-b,max(d.x,d.y)); }
  /* a bar late at night, out of focus: green wall, dark wood below, a gilt frame and a lamp */
  vec3 bar(vec2 p){ float E=.5*uRes.x/uRes.y, k=min(E/.8,1.); vec3 c=mix(vec3(.045,.085,.068),vec3(.105,.215,.165),smoothstep(-.15,.45,p.y)); c*=.75+.25*smoothstep(.05,.02,abs(fract(p.x*2.3+.2)-.5)*.5-.15); c=mix(c,vec3(.050,.036,.026),smoothstep(-.12,-.18,p.y)); c=mix(c,vec3(.115,.078,.046),soft(p,vec2(0.,-.135),vec2(9.,.012),.012));
    vec2 F=vec2(-.50*k,.19); float f=soft(p,F,vec2(.22*k,.27),.014), g=soft(p,F,vec2(.185*k,.235),.014); c=mix(c,mix(vec3(.16,.105,.042),vec3(.40,.28,.12),smoothstep(.1,-.25,p.x+p.y+.2)*.0+smoothstep(.35,.75,vn(p*14.))),f-g); c=mix(c,vec3(.026,.030,.028),g); c=mix(c,vec3(.075,.062,.046),soft(p,F+vec2(.02,-.1),vec2(.07*k,.12),.05)*g);
    float d=length((p-vec2(.56*k,.20))*vec2(1.,1.2)); c+=vec3(.95,.52,.18)*(.40*exp(-d*6.5)+.45*exp(-d*d*700.)); for(int i=0;i<5;i++){ float x=(.30+.10*float(i))*k, hh=.05+.03*white(vec2(float(i),2.)); c=mix(c,mix(vec3(.10,.075,.03),vec3(.06,.10,.07),white(vec2(float(i),5.))),soft(p,vec2(x,-.10+hh*.5),vec2(.018*k,hh*.5),.012)); } return c; }
  /* a hall in brass light: almost black, warm light from above, tall arches lost in the haze */
  vec3 brass(vec2 p){ float E=.5*uRes.x/uRes.y, k=min(E/.8,1.); float r=length((p-vec2(0.,.30))*vec2(.75,1.)); vec3 c=mix(vec3(.43,.33,.17),vec3(.15,.112,.060),smoothstep(0.,.45,r)); c=mix(c,vec3(.035,.028,.020),smoothstep(.30,.95,r)); for(int i=0;i<3;i++){ float x=abs(p.x)-(.22+.26*float(i))*k, y=max(p.y-.16,0.); float a=smoothstep(.10,.075,length(vec2(x,y)))*smoothstep(-.42,-.30,p.y); c=mix(c,c*.50,a*.8); c+=vec3(.20,.14,.06)*exp(-pow((length(vec2(x,y))-.105)/.010,2.))*smoothstep(-.4,.3,p.y)*.6; }
    c+=vec3(.10,.07,.03)*(vn(p*vec2(3.,5.))-.5)*.8; return max(c,vec3(.012)); }
  /* a club: big blurred lights in violet and blue, a wall of small lamps on the right */
  vec3 club(vec2 p){ float E=.5*uRes.x/uRes.y, k=min(E/.8,1.); p.x/=k; vec3 c=vec3(.040,.018,.120); float w=p.x+.06*sin(p.y*5.); c+=vec3(.36,.16,.78)*exp(-pow((w+.30)/.15,2.))*(.5+.5*vn(p*vec2(3.,2.)+3.)); c+=vec3(.12,.30,.88)*exp(-pow((w+.46)/.07,2.))*smoothstep(-.25,.35,p.y); c+=vec3(.74,.62,.96)*exp(-pow(length((p-vec2(-.16,.16))*vec2(1.2,.8))/.17,2.)); c+=vec3(.34,.22,.70)*smoothstep(.10,.45,p.x)*smoothstep(.95,.5,p.x); c+=vec3(.60,.50,.95)*exp(-pow(length(p-vec2(.40,-.16))/.17,2.))*.8; c+=vec3(.80,.16,.55)*exp(-pow(length(p-vec2(.62,.26))/.16,2.))*.45; return min(c,vec3(.93,.90,.98)); }
  vec3 place(vec2 p){ return uMood==0.?bar(p):uMood==1.?brass(p):uMood==2.?club(p):street(p); }
  void main(){ vec2 px=gl_FragCoord.xy; vec3 c=place((px-.5*uRes)/uRes.y); float hgt=.5;
    for(int l=0;l<4;l++){ float s=uRes.y*(l==0?.105:l==1?.058:l==2?.030:.015), den=l==0?1.:l==1?.9:l==2?.62:.30; vec2 g=px/s;
      for(int i=0;i<35;i++){ vec2 id=floor(g)+vec2(i%7-3,i/7-2)+float(l)*131.; float r=white(id), r2=white(id+5.3), r3=white(id+11.7); if(r3>den) continue; vec2 ce=(id-float(l)*131.+vec2(r,r2))*s, a=(ce-.5*uRes)/uRes.y; float tw=0., an=r2<.5?1.57+(r-.5)*.30:(r-.5)*.5; float co=cos(an), si=sin(an); vec2 d=mat2(co,-si,si,co)*(px-ce)/s;
        float hair=vn(vec2(d.y*22.+r*90.,d.x*1.1+r2*50.)), A=(1.-smoothstep(.36,.43,abs(d.y)*mix(1.,1.5,tw)+.05*hair))*(1.-smoothstep(.75,1.,abs(d.x)/mix(1.5,.95,tw)+(hair-.5)*.45))*(.55+.45*hair); if(A<=.002) continue;
        vec3 t=place(a)*(.91+.18*r3)+(r2-.5)*vec3(.012,.020,.022); t*=.95+.10*hair; c=mix(c,t,A*(l==3?.85:.95)); hgt=mix(hgt,hair,A); } }
    vec2 a=(px-.5*uRes)/uRes.y; vec2 wv=(vec2(vn(px*.05),vn(px*.05+40.))-.5)*.0035; c=mix(c,place(a+wv)*(.95+.10*hgt),.66);
    if(uMood<2.5) c=mix(c,place(a),.62); if(uMood==2.){ vec2 g=fract(a*95.)-.5; c*=mix(1.,.62+.55*smoothstep(.42,.22,length(g)),smoothstep(.12,.30,a.x)); }
    o=vec4(c,hgt); }`, { uRes: U.uRes, uMood: show.u.uMood });

/* four kinds of light for the painted look; its icon, pressed again, brings the next one. In each: lit skin, skin in shade, hair and coat, edge light right and left, beams and haze */
const MOODS = [{ n: 'Quán đêm', k: [.84, .83, .72], s: [.60, .57, .52], h: [1.1, .88, .74], r: [.42, .62, .47], l: [.92, .55, .27], b: [.50, .42, .24] }, { n: 'Ánh đồng', k: [.99, .95, .80], s: [.54, .48, .42], h: [1.25, 1.02, .74], r: [1, .80, .44], l: [.98, .70, .34], b: [.95, .72, .36] }, { n: 'Neon', k: [.68, .91, .95], s: [.27, .44, .66], h: [.62, 1.05, 1.42], r: [.82, .62, 1], l: [.56, .44, 1], b: [.62, .42, 1] }, { n: 'Phố ngầm', k: [1, 1, 1], s: [1, 1, 1], h: [1, 1, 1], r: [.70, .86, .88], l: [.98, .60, .36], b: [.50, .80, .66] }];
let mood = 0, moodT = 1, moodTo = 0;                      // moodT runs 0 to 1 while the light goes down and comes up again
function setMood(i) { const m = MOODS[mood = i]; U.uKeyT.value.fromArray(m.k); U.uShT.value.fromArray(m.s); U.uHairT.value.fromArray(m.h); U.uRimR.value.fromArray(m.r); U.uRimL.value.fromArray(m.l); show.u.uBeam.value.fromArray(m.b); show.u.uMood.value = i; backOld = true; pics[2].fresh = true; const e = $('mood'); if (e) e.textContent = m.n; }
function nextMood() { if (moodT < 1) return; moodTo = (mood + 1) % MOODS.length; moodT = 0; }
function lights(dt) { if (moodT >= 1) return; moodT = Math.min(1, moodT + dt / 1.2); if (moodT >= .5 && mood !== moodTo) setMood(moodTo); show.u.uDim.value = Math.pow(Math.abs(moodT * 2 - 1), .8); }
let look = 0, wipe = 1, side = 1; const layers = LOOKS.map(k => $('in-' + k));
const WIPE = 5;                                           // seconds one change takes
function mask() {                                         // the words on screen change where the line passes, with the same slant as the picture
  const th = side > 0 ? 135 : 225, p = (-.04 + 1.23 * show.u.uK.value - .04) * 100, k = wipe < 1; show.u.uAng.value.set(Math.sin(th * Math.PI / 180), Math.cos(th * Math.PI / 180));
  layers.forEach((el, i) => { const m = !k ? 'none' : i === show.u.uB.value ? `linear-gradient(${th}deg,#000 ${p - 3}%,transparent ${p}%)` : `linear-gradient(${th}deg,transparent ${p - 3}%,#000 ${p}%)`; el.style.maskImage = el.style.webkitMaskImage = m; document.documentElement.classList.toggle('wiping', k); el.style.visibility = (k ? i === show.u.uA.value || i === show.u.uB.value : i === look) ? 'visible' : 'hidden'; });
}
let turn = 1, after = -1;                                 // turn -1: the line runs back, because the look it was leaving has been chosen again
function go(to, now) { show.u.uA.value = now ? to : look; show.u.uB.value = to; look = to; turn = 1; wipe = now ? 1 : 0; show.u.uK.value = wipe; side = Math.random() < .5 ? 1 : -1; mask(); }
const marks = [...document.querySelectorAll('#bar button')];
function choose(i) {                                      // an icon in the bar was pressed
  if (i === 4 && look === 4 && wipe >= 1) return nextMood();
  document.documentElement.dataset.look = LOOKS[i]; marks.forEach((b, k) => b.setAttribute('aria-pressed', k === i)); history.replaceState(null, '', '#' + LOOKS[i]); after = -1;
  if (wipe >= 1) { if (i !== look) go(i); } else if (i === show.u.uB.value) { turn = 1; look = i; } else if (i === show.u.uA.value) { turn = -1; look = i; } else after = i;
}
marks.forEach((b, i) => b.onclick = () => choose(i));
addEventListener('hashchange', () => { const i = LOOKS.indexOf(location.hash.slice(1)); if (i >= 0) choose(i); });
function looks(dt) {
  if (wipe >= 1) return; wipe = Math.max(0, Math.min(1, wipe + turn * dt / WIPE));
  if (turn < 0 && wipe <= 0) { show.u.uB.value = show.u.uA.value; wipe = 1; }
  const k = wipe; show.u.uK.value = k >= 1 ? 1 : k * .55 + k * k * (3 - 2 * k) * .45; if (k >= 1) { turn = 1; show.u.uA.value = look = show.u.uB.value; }
  mask(); if (k >= 1 && after >= 0) { const i = after; after = -1; if (i !== look) go(i); }
}

/* ---------- holding: the picture of the head comes apart into grains that drift like smoke, and gathers again when let go ---------- */
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
let amt = calm ? 0 : 1; 
const DUST = `precision highp float; uniform sampler2D tHead; uniform vec2 uRes,uAt; uniform float uB,uAmt,uT,uRaw;
  float h21(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); } vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
  float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h22(i).x,h22(i+vec2(1,0)).x,f.x),mix(h22(i+vec2(0,1)).x,h22(i+vec2(1,1)).x,f.x),f.y); }
  float flight(vec2 id){ vec2 p=(id+.5)*uB; float d=length(p-uAt)/uRes.y, thr=min(d*1.1,.8)+.22*n2(p/uRes.y*16.)+.12*h22(id).x; return clamp((uAmt*1.75-thr)/.6,0.,1.); }
`;
const dU = { tHead: { value: null }, uRes: U.uRes, uAt: { value: new THREE.Vector2() }, uB: { value: 4 }, uAmt: { value: 1 }, uRaw: { value: 0 }, uT: U.uT };
const dustBack = pass(DUST + `in vec2 vUv; out vec4 o; void main(){ o=flight(floor(gl_FragCoord.xy/uB))>0.?vec4(0,0,0,1):texture(tHead,vUv); }`, dU), dustScene = new THREE.Scene(), dustGeo = new THREE.BufferGeometry(); dustGeo.setDrawRange(0, 1);
const dustPts = new THREE.Points(dustGeo, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: dU, vertexShader: DUST + `out vec3 vC;
  void main(){ float nx=ceil(uRes.x/uB); vec2 id=vec2(mod(float(gl_VertexID),nx),floor(float(gl_VertexID)/nx)), p=(id+.5)*uB, r=h22(id+.7), r2=h22(id*1.7+9.); float e=flight(id); vec4 c=textureLod(tHead,p/uRes,0.); gl_Position=vec4(2.,2.,0.,1.); gl_PointSize=1.; vC=vec3(0.); if(e<=0.||c.a>.75) return;
    float H=uRes.y, f=e*e*(3.-2.*e); vec2 q=p/H*2.6; float t=uT*.10; float a=n2(q+t)*9.5+n2(q*2.7-t*1.3)*5.+r.x*1.1; vec2 away=p-uAt; away/=length(away)+H*.03;
    vec2 g=p+H*f*(vec2(cos(a),sin(a))*(.05+.13*r.y*r.y)+away*(.02+.07*r2.x)+vec2(0.,.035)+.012*vec2(sin(uT*1.3+r.x*40.),cos(uT*1.1+r.y*40.))); float z=(r2.y-.45)*f; g=mix(uRes*.5,g,1.+z*.35);
    gl_Position=vec4(g/uRes*2.-1.,0.,1.); gl_PointSize=uB*mix(1.45,.50+.75*r.x*r.x,f)*(1.+z*.9); vC=c.rgb/max(1.-c.a,.2); if(uRaw<.5) vC=vC*(1.+.9*f)+.012*f; }`, fragmentShader: `in vec3 vC; out vec4 o; void main(){ if(length(gl_PointCoord-.5)>.52) discard; o=vec4(vC,0.); }` })); dustPts.frustumCulled = false; dustScene.add(dustPts);
function scatter(dt) { amt = S.hold ? Math.min(1, amt + dt / 2.4) : Math.max(0, amt - dt / 2.6); if (calm && !S.hold) amt = 0; show.u.uInk.value = Math.max(0, 1 - amt * 6); }
function scattered(tex, pic, raw) {
  if (amt <= 0) return tex;
  const R = U.uRes.value; dU.uB.value = Math.max(2, Math.round(Math.sqrt(R.x * R.y / (phone ? 130000 : 260000)))); dustGeo.setDrawRange(0, Math.ceil(R.x / dU.uB.value) * Math.ceil(R.y / dU.uB.value)); dU.uAmt.value = amt * amt * (3 - 2 * amt); dU.tHead.value = tex; dU.uRaw.value = raw;
  pic.dust.setSize(R.x, R.y); gl.setRenderTarget(pic.dust); gl.render(dustBack.s, flat); gl.autoClear = false; gl.render(dustScene, flat); gl.autoClear = true; return pic.dust.texture;
}

/* ---------- life: blinking, breathing and gusts of wind ---------- */
const life = { wait: 2.2, at: -1, twice: false, breath: 0, gusts: [], next: 1.5, want: new THREE.Vector3() };
function alive(t, dt) {
  if (life.at < 0 && (life.wait -= dt) < 0) life.at = 0;
  if (life.at >= 0) { life.at += dt; const x = life.at, c = x < .085 ? x / .085 : x < .125 ? 1 : 1 - (x - .125) / .20; U.uBlink.value = Math.max(0, Math.min(1, c * c * (3 - 2 * c))); if (x > .325) { U.uBlink.value = 0; life.at = -1; life.twice = !life.twice && Math.random() < .16; life.wait = life.twice ? .12 : 1.8 + Math.random() * 4.2; } }
  const b = (t / 4.4) % 1, up = b < .42 ? b / .42 : 1 - (b - .42) / .58; life.breath = up * up * (3 - 2 * up); U.uBreath.value = life.breath;
  if ((life.next -= dt) < 0) {                            // a new gust: often, but each with its own strength, length and side; now and then a strong one
    const strong = Math.random() < .28, s = strong ? .85 + Math.random() * .45 : .25 + Math.random() * .45, a = (Math.random() < .5 ? 0 : Math.PI) + (Math.random() - .5) * 1.7, len = 1.4 + Math.random() * (strong ? 2.6 : 2.2);
    life.gusts.push({ t: 0, rise: .45 + Math.random() * .5, len, d: new THREE.Vector3(Math.cos(a) * s, .10 * s, -Math.abs(Math.sin(a)) * s) }); life.next = Math.random() < .25 ? .6 + Math.random() : 1.1 + Math.random() * 2.7;
  }
  life.want.set(0, 0, 0); for (const g of life.gusts) { g.t += dt; const k = g.t < g.rise ? g.t / g.rise : Math.max(0, 1 - (g.t - g.rise) / g.len), e = k * k * (3 - 2 * k); life.want.addScaledVector(g.d, e); g.dead = g.t > g.rise + g.len; }
  life.gusts = life.gusts.filter(g => !g.dead); if (life.want.length() > 1.5) life.want.setLength(1.5); if (calm) life.want.multiplyScalar(.35);
  U.uDir.value.lerp(life.want, 1 - Math.exp(-dt * 6)); U.uWind.value = .30 + .45 * U.uDir.value.length();
}

/* ---------- interaction ---------- */
const start = { yaw: -.30, pitch: 0 }, S = { yaw: start.yaw, pitch: 0, vy: 0, vp: 0, ty: start.yaw, tp: 0, dist: .95, tdist: .95, mx: 0, my: 0, drag: false, hold: false, seen: false };
let silk = null; const lag = { x: 0, vx: 0, y: 0, vy: 0, py: S.yaw, pp: 0 }, ptr = new Map(); let pinch = 0, hx = 0, hy = 0;
const HOLD = 350; let holdT = 0, px0 = 0, py0 = 0, idle = 0;
const press = (x, y) => { S.hold = true; dU.uAt.value.set(x / innerWidth * U.uRes.value.x, (1 - y / innerHeight) * U.uRes.value.y); hint(); };
const hint = () => { $('hint').style.opacity = 0; };
const letGo = () => { clearTimeout(holdT); S.hold = false; };
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, e); idle = 0; canvas.classList.add('hold'); letGo(); if (ptr.size === 1 && e.button === 0) { px0 = e.clientX; py0 = e.clientY; holdT = setTimeout(() => press(px0, py0), HOLD); } });
const up = e => { ptr.delete(e.pointerId); pinch = 0; letGo(); if (!ptr.size) { S.drag = false; canvas.classList.remove('hold'); } };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('blur', () => { ptr.clear(); letGo(); S.drag = false; canvas.classList.remove('hold'); });
addEventListener('pointermove', e => {
  S.mx = e.clientX / innerWidth * 2 - 1; S.my = 1 - e.clientY / innerHeight * 2; S.seen = e.pointerType === 'mouse' || ptr.size > 0; idle = Math.min(idle, 2);
  const p = ptr.get(e.pointerId); if (!p) return; idle = 0;
  if (ptr.size === 1 && !S.hold) { if (!S.drag && Math.hypot(e.clientX - px0, e.clientY - py0) < 7) return; if (!S.drag) { S.drag = true; clearTimeout(holdT); hint(); } S.ty += (e.clientX - p.clientX) * .0065; S.tp = Math.max(-.6, Math.min(.6, S.tp + (e.clientY - p.clientY) * .0045)); }
  ptr.set(e.pointerId, e);
  if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) zoom(pinch / d); pinch = d; }
});
const zoom = f => { S.tdist = Math.max(.42, Math.min(2.0, S.tdist * f)); idle = 0; };
canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * .0011)); }, { passive: false });
addEventListener('keydown', e => { if (e.key >= '1' && e.key <= LOOKS.length) return choose(e.key - 1); if (e.key === ' ' && e.target === document.body) { e.preventDefault(); if (!e.repeat) press(innerWidth / 2, innerHeight / 2); return; } const k = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key]; if (k) { idle = 0; S.ty += k[0]; S.tp = Math.max(-.6, Math.min(.6, S.tp + k[1])); } });
addEventListener('keyup', e => { if (e.key === ' ') letGo(); });

/* ---------- close-up: the eyes as the manga's cut-in shows them ---------- */
const near = { cam: new THREE.PerspectiveCamera(), rt: new THREE.WebGLRenderTarget(4, 4, { samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) }), hist: [flatRT(), flatRT()], hi: 0, fresh: true }; show.u.tNearD.value = near.rt.depthTexture;
function cutIn() {
  const w = innerWidth, h = innerHeight, bar = $('bar').offsetHeight, tall = w / h < .9, c = tall ? { x: w * .5, y: h * .80, hw: w * .56, hh: h * .062 } : { hw: Math.min(w * .140, h * .30), hh: Math.min(w * .058, h * .105), y: h * .72 }; if (!tall) c.x = 34 + c.hw + c.hh * .35;
  show.u.uCut.value.set(c.x * dpr, (h - c.y) * dpr, c.hw * dpr, c.hh * dpr); const bw = c.hw * 2 + c.hh * .5, bh = c.hh * 2 + c.hw * .16, W = Math.round(bw * dpr), H = Math.round(bh * dpr); near.rt.setSize(W, H); for (const x of near.hist) x.setSize(W, H);
  tmp.set(.006, .031, -.002).applyMatrix4(head.matrixWorld); const dist = cam.position.distanceTo(tmp); tmp.project(cam); const px = (tmp.x * .5 + .5) * w, py = (.5 - tmp.y * .5) * h - bar * .5, cw = .15 * h / (2 * Math.tan(cam.fov * Math.PI / 360) * dist), ch = cw * bh / bw, N = near.cam;
  N.fov = cam.fov; N.near = cam.near; N.far = cam.far; N.aspect = w / h; N.position.copy(cam.position); N.quaternion.copy(cam.quaternion); N.setViewOffset(w, h, px - cw / 2, py - ch / 2, cw, ch); N.updateMatrixWorld();
  const was = U.uPx.value; U.uPx.value = 2 * Math.tan(cam.fov * Math.PI / 360) / h * ch / H; U.uData.value = 4; U.uArt.value = 1; U.uHatch.value = .00105; const all = H2.map(x => x.mesh.geometry.instanceCount); H2.forEach((x, i) => { x.lk.visible = true; x.mesh.geometry.instanceCount = Math.min(all[i], x.k > 12 ? 120 : 300); }); gl.setRenderTarget(near.rt); gl.clear(); gl.render(scene, N); U.uPx.value = was; H2.forEach((x, i) => { x.lk.visible = false; x.mesh.geometry.instanceCount = all[i]; }); U.uArt.value = 0; U.uHatch.value = .00155;
}

/* ---------- frame ---------- */
function size() {
  const w = innerWidth, h = innerHeight; gl.setPixelRatio(dpr); gl.setSize(w, h, false); const W = Math.round(w * dpr), H = Math.round(h * dpr); rt.setSize(W, H); for (const p of pics) p.fresh = true; near.fresh = true; backOld = skyOld = gloomOld = true; show.u.uDpr.value = dpr; show.u.uBar.value = $('bar').offsetHeight - 6; U.uRes.value.set(W, H); if (!S.hold) dU.uAt.value.set(W / 2, H * .55);
  cam.aspect = w / h; cam.setViewOffset(w, h, 0, -$('bar').offsetHeight * .5, w, h); cam.updateProjectionMatrix();   // the head sits in the middle of what the bar leaves free
  U.uPx.value = 2 * Math.tan(cam.fov * Math.PI / 360) / H;
}
addEventListener('resize', size);
let smT = 0, last = 0, slow = 0, frames = 0, fpsT = 0, Hn = 0;
const tune = n => { Hn = n; const W0 = 3.8541664e-05, f = n / 30000;
  for (const x of H2) { x.mesh.geometry.instanceCount = Math.round(x.n * Math.min(1, f)); x.sm.geometry.instanceCount = Math.round(Math.min(x.n, x.k > 12 ? 4000 : 7000) * Math.min(1, f)); x.u.uW.value = W0 * 82962 / n * 2.2; x.u.uN.value = W0 * 1.8 * Math.pow(82962 / n, .7); } };
const tmp = new THREE.Vector3(), inv = new THREE.Matrix4();
function frame(ms) {
  const t = ms / 1000, dt = Math.max(.001, Math.min(.05, t - last || .016)); last = t; U.uT.value = t; U.uF.value = (U.uF.value + 1) % 64;
  alive(t, dt);
  if (!S.hold && !ptr.size) idle += dt; const far = calm ? 0 : Math.max(0, Math.min(1, (idle - 3) / 5)), g = 1 - Math.exp(-dt * .55 * far * far);                // left alone, the view drifts slowly around the head
  if (far) { const turn = Math.round((S.ty - start.yaw) / (2 * Math.PI)) * 2 * Math.PI; S.ty += (turn + Math.sin(t * .13) * .62 + Math.sin(t * .071 + 1) * .16 - S.ty) * g; S.tp += (Math.sin(t * .097 + .6) * .07 - S.tp) * g; S.tdist += (.95 + .06 * Math.sin(t * .083) - S.tdist) * g; }
  const follow = S.seen && !S.drag && !S.hold; const ease = 1 - Math.exp(-dt * 9);
  hx += ((follow ? S.mx * .13 : 0) - hx) * (1 - Math.exp(-dt * 3)); hy += ((follow ? -S.my * .07 : 0) - hy) * (1 - Math.exp(-dt * 3));
  S.yaw += (S.ty - S.yaw) * ease; S.pitch += (S.tp - S.pitch) * ease; S.dist += (S.tdist - S.dist) * ease;
  const yaw = S.yaw + hx + Math.sin(t * .5) * .012, pitch = S.pitch + hy + Math.sin(t * .8) * .004 - life.breath * .010;
  /* hair is a spring that lags behind the head */
  const ax = -(yaw - lag.py), ay = -(pitch - lag.pp); lag.py = yaw; lag.pp = pitch; lag.x += ax * .85; lag.y += ay * .7;
  for (let i = 0, h = dt / 4; i < 4; i++) { lag.vx += (-95 * lag.x - 6.5 * lag.vx) * h; lag.x += lag.vx * h; lag.vy += (-120 * lag.y - 8 * lag.vy) * h; lag.y += lag.vy * h; }
  const cl = (v, m) => m * Math.tanh(v / m); U.uLag.value.set(cl(lag.x, .55), cl(lag.y, .3));
  if (silk) silk.tick(dt, { pitch, yaw, lift: life.breath * .0022 }, life.breath);                                 // the cloth follows the body by its own physics
  head.matrixAutoUpdate = false; head.matrix.makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'XYZ')); tmp.copy(pivot).applyMatrix4(head.matrix); head.matrix.setPosition(pivot.x - tmp.x, pivot.y - tmp.y + life.breath * .0022, pivot.z - tmp.z); head.matrixWorldNeedsUpdate = true;
  const d = 1.30 * S.dist * Math.max(1, .62 / cam.aspect), cy = S.dist < 1 ? -.050 + (1 - S.dist) * .14 : -.050 - (S.dist - 1) * .16; cam.position.set(0, cy + .012, d); cam.lookAt(0, cy, 0); cam.updateMatrixWorld(); head.updateMatrixWorld();   // head and shoulders; closer in, the eyes come to the middle
  inv.copy(head.matrixWorld).invert(); U.uEye.value.copy(cam.position).applyMatrix4(inv);
  /* gaze: towards the pointer when following, else towards the viewer, with small darts */
  const e = U.uEye.value; let gx = e.x / Math.max(.3, e.z) * .9 + (S.seen ? S.mx * .55 : 0), gy = (e.y - .03) / Math.max(.3, e.z) * .9 + (S.seen ? S.my * .4 : 0);
  const dart = Math.sin(Math.floor(t * .9) * 12.9898) * .03; gx = Math.max(-1, Math.min(1, gx + dart)); gy = Math.max(-1, Math.min(1, gy)); const k = 1 - Math.exp(-dt * 11); U.uGaze.value.x += (gx * .0026 - U.uGaze.value.x) * k; U.uGaze.value.y += (gy * .0011 - U.uGaze.value.y) * k;
  if ((smT ^= 1)) { gl.setRenderTarget(smRT); gl.clear(); gl.render(smScene, smCam); }
  looks(dt); lights(dt); scatter(dt); const moving = Math.min(1, (Math.abs(ax) + Math.abs(ay)) / dt * .8 + (wipe < 1 ? .2 : 0) + U.uDir.value.length() * .25);
  { const at = y => (tmp.set(0, y, -.02).applyMatrix4(head.matrixWorld).project(cam).y * .5 + .5) * rt.height; show.u.uNeck.value.set(at(-.082), at(-.128)); }
  show.u.uPar.value.set(-yaw * .022, pitch * .03); if (backOld && (show.u.uB.value === 4 || show.u.uA.value === 4)) { backOld = false; backRT.setSize(rt.width, rt.height); gl.setRenderTarget(backRT); gl.render(backdrop.s, flat); }
  if (gloomOld && (show.u.uB.value === 3 || show.u.uA.value === 3)) { gloomOld = false; gloomRT.setSize(rt.width, rt.height); gl.setRenderTarget(gloomRT); gl.render(gloom.s, flat); }
  if (skyOld && (show.u.uB.value === 5 || show.u.uA.value === 5)) { skyOld = false; skyRT.setSize(rt.width, rt.height); gl.setRenderTarget(skyRT); gl.render(sky.s, flat); }
  const pair = [FACTS[show.u.uA.value], FACTS[show.u.uB.value]];
  for (const k of [0, 1, 2, 3, 4]) {                               // only the picture that the looks on screen need is drawn
    const p = pics[k]; if (pair[1] !== k && !(wipe < 1 && pair[0] === k)) { p.fresh = true; continue; }
    if (wipe < 1 && pair[0] !== pair[1] && !p.fresh && pair[U.uF.value & 1] !== k) continue;                // while both are needed they take turns
    for (const h of p.hist) h.setSize(rt.width, rt.height); U.uData.value = k; const blink = U.uBlink.value; if (k === 3) U.uBlink.value = blink * 1.36 - .36; if (k === 4) U.uBlink.value = blink * .92 + .08; U.uArt.value = [0, 0, 1, 2, 1][k]; const fly = []; for (const x of H2) { x.lk.visible = k >= 2; fly.push(x.mesh.geometry.instanceCount); if (k >= 2) x.mesh.geometry.instanceCount = Math.min(fly.at(-1), x.k > 12 ? 120 : 300); } const to = k ? rt2 : rt; to.setSize(rt.width, rt.height); gl.setRenderTarget(to); gl.clear(); gl.render(scene, cam); H2.forEach((x, i) => { x.mesh.geometry.instanceCount = fly[i]; x.lk.visible = false; }); U.uArt.value = 0; U.uBlink.value = blink; blend.u.tNew.value = to.texture;
    blend.u.uK.value = p.fresh ? 1 : k === 1 || k === 4 ? Math.min(1, .5 + (Math.abs(ax) + Math.abs(ay)) / dt * 4) : .30 + .5 * moving;   /* facts must not be mixed while the head turns */ p.fresh = false; blend.u.tOld.value = p.hist[p.hi].texture; p.hi ^= 1; gl.setRenderTarget(p.hist[p.hi]); gl.render(blend.s, flat);
    show.u[['tHead', 'tData', 'tPaint', 'tAnime', 'tInk'][k]].value = scattered(p.hist[p.hi].texture, p, k ? 1 : 0);
  }
  const inManga = LOOKS.indexOf('manga'); show.u.uGust.value = U.uDir.value.length();
  if (show.u.uB.value === inManga || (wipe < 1 && show.u.uA.value === inManga)) {
    cutIn(); blend.u.tNew.value = near.rt.texture; blend.u.uK.value = near.fresh ? 1 : Math.min(1, .5 + (Math.abs(ax) + Math.abs(ay)) / dt * 8); near.fresh = false; blend.u.tOld.value = near.hist[near.hi].texture; near.hi ^= 1; gl.setRenderTarget(near.hist[near.hi]); gl.render(blend.s, flat); show.u.tNear.value = near.hist[near.hi].texture;
  } else near.fresh = true;
  gl.setRenderTarget(null); gl.render(show.s, flat);
  frames++; if (t - fpsT > 1) { const f = frames / (t - fpsT); frames = 0; fpsT = t; if (Q.has('fps')) { $('fps').style.display = 'block'; $('fps').textContent = `${f.toFixed(0)} hình/giây, ${(Hn / 1000).toFixed(0)} nghìn sợi, ${gl.domElement.width}×${gl.domElement.height}`; }
    if (!document.hidden && t > 4 && !Q.has('lock')) { if (f < 34 && wipe >= 1) { if (++slow >= 2) { slow = 0; if (dpr > 1) { dpr = Math.max(1, dpr - .35); size(); } else if (Hn > 16000) tune(Math.max(16000, Math.round(Hn * .75))); else if (dpr > .8) { dpr = .8; size(); } } } else slow = 0; } }
}
(async () => {
  try {
    const D = await load(), M = D.man; const sh_ = shirt(D); await sh_.ready; silk = sh_; head.add(skin(D), sh_.grp, eyes(D), bits(D));
    H2 = ['m', 'l'].map(q => ({ ...strands2(D.get(q + '_pos'), D.get(q + '_aux'), D.get(q + '_lit'), M[q].n, M[q].k), k: M[q].k })); for (const x of H2) { head.add(x.mesh, x.lk); smScene.add(x.sm); } head.add(fine(D.get('f_pos'), D.get('f_aux'), M.fine.n, M.fine.k));
    tune(+Q.get('n') || (phone ? 16000 : 30000)); size(); gl.setAnimationLoop(frame); $('lbar').style.width = '100%'; requestAnimationFrame(() => $('load').classList.add('off')); setMood(Math.max(0, Math.min(3, +Q.get('mood') || 0))); const first = Math.max(0, LOOKS.indexOf(location.hash.slice(1))); go(first, true); document.documentElement.dataset.look = LOOKS[first]; marks.forEach((b, k) => b.setAttribute('aria-pressed', k === first)); setTimeout(() => $('hint').style.opacity = 1, 3500); setTimeout(hint, 11000);
    window.__hd = { silk, setMood, pics, go, choose, frame, S, U, gl, tune, life, dU, show, LOOKS, set amt(v) { amt = v; }, get amt() { return amt; }, set wipe(v) { wipe = v; }, get wipe() { return wipe; } };
  } catch (e) { $('ltxt').textContent = 'Không tải được: ' + e.message; console.error(e); }
})();
