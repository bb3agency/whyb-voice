/**
 * OUR LIGHT AS ONE SMALL SHADER: slow warped noise read along a palette's path, with its light laid
 * over. It is soft everywhere, so it is painted small (`LIGHT_SIZE` square) and stretched, and the
 * grain is a picture over it: a phone paints about 37,000 points a frame, not a whole screen.
 */
export const LIGHT_SIZE = 192;
/** Where in the noise every light starts, so the stills and the moving light are the same picture. */
export const PLACE = 34;

export const VERTEX = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

export const FRAGMENT = `precision highp float;
uniform float R,T,S;uniform vec3 C[6];
vec3 m3(vec3 x){return x-floor(x/289.)*289.;}
vec2 m2(vec2 x){return x-floor(x/289.)*289.;}
vec3 perm(vec3 x){return m3((x*34.+1.)*x);}
// Simplex noise, Ashima Arts (MIT, github.com/ashima/webgl-noise).
float noise(vec2 v){
  const vec4 c=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439);
  vec2 i=floor(v+dot(v,c.yy)),x0=v-i+dot(i,c.xx);
  vec2 i1=x0.x>x0.y?vec2(1.,0.):vec2(0.,1.);
  vec4 x12=x0.xyxy+c.xxzz;x12.xy-=i1;i=m2(i);
  vec3 p=perm(perm(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.));
  vec3 q=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.);q*=q;q*=q;
  vec3 x=2.*fract(p*c.www)-1.,h=abs(x)-.5,a0=x-floor(x+.5);
  q*=1.79284291400159-.85373472095314*(a0*a0+h*h);
  vec3 g;g.x=a0.x*x0.x+h.x*x0.y;g.yz=a0.yz*x12.xz+h.yz*x12.yw;
  return 130.*dot(q,g);
}
vec3 along(float at){
  float k=clamp(at,0.,1.)*4.;
  vec3 o=mix(C[0],C[1],smoothstep(0.,1.,k));
  o=mix(o,C[2],smoothstep(1.,2.,k));o=mix(o,C[3],smoothstep(2.,3.,k));
  return mix(o,C[4],smoothstep(3.,4.,k));
}
vec3 srgb(vec3 o){
  vec3 l=vec3(o.x+.3963377774*o.y+.2158037573*o.z,o.x-.1055613458*o.y-.0638541728*o.z,o.x-.0894841775*o.y-1.291485548*o.z);
  l=l*l*l;
  vec3 c=vec3(4.0767416621*l.x-3.3077115913*l.y+.2309699292*l.z,-1.2684380046*l.x+2.6097574011*l.y-.3413193965*l.z,-.0041960863*l.x-.7034186147*l.y+1.707614701*l.z);
  return pow(clamp(c,0.,1.),vec3(1./2.2));
}
void main(){
  float t=T;vec2 p=gl_FragCoord.xy/R*vec2(1.12,.74)+S;
  p+=.24*vec2(noise(p*.8+vec2(t,-t*.6)),noise(p*.8+vec2(5.2-t*.7,1.3+t*.5)));
  float n=noise(p*vec2(1.1,.75)+vec2(t*.7,-t*.5))*.62+noise(p*vec2(2.1,1.1)+vec2(7.-t*.6,3.+t*.4))*.26;
  float light=smoothstep(0.,.95,noise(p*vec2(1.5,.8)+vec2(-4.+t*.5,8.-t*.7)));
  gl_FragColor=vec4(srgb(mix(along(.42+n*.7+light*.42),C[5],light*light*.9)),1.);
}`;

/** Paints a light on a canvas, or null where the browser cannot. */
export function lightPainter(canvas: HTMLCanvasElement): ((stops: Float32Array, at: number) => void) | null {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader || !program) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  if (!program) return null;
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  // One triangle over the whole picture.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.uniform1f(gl.getUniformLocation(program, "R"), canvas.width);
  gl.uniform1f(gl.getUniformLocation(program, "S"), PLACE);
  const time = gl.getUniformLocation(program, "T");
  const colours = gl.getUniformLocation(program, "C");
  return (stops, at) => {
    gl.uniform3fv(colours, stops);
    gl.uniform1f(time, at);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
