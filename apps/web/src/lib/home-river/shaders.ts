/** Sombreadores da água, escritos à mão. Unidades em pixel de CSS. */
export const FULL_VS = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}`;

/** A água lembra do toque. r,g: onda atual e anterior; b,a: quanto foi empurrada. */
export const SIM_FS = `#version 300 es
precision highp float;uniform sampler2D s;uniform vec2 px,W;uniform float dy;uniform vec4 e[8];uniform vec4 v[8];out vec4 o;
void main(){vec2 u=gl_FragCoord.xy*px;u.y+=dy;vec4 c=texture(s,u);
 vec4 a=texture(s,u+vec2(px.x,0)),b=texture(s,u-vec2(px.x,0)),d=texture(s,u+vec2(0,px.y)),f=texture(s,u-vec2(0,px.y));
 float h=((a.r+b.r+d.r+f.r)*.5-c.g)*.966;vec2 q=mix(c.ba,(a.ba+b.ba+d.ba+f.ba)*.25,.35)*.972;
 vec2 p=vec2(gl_FragCoord.x*px.x,1.-gl_FragCoord.y*px.y)*W;
 for(int i=0;i<8;i++){float k=exp(-dot(p-e[i].xy,p-e[i].xy)/(e[i].w*e[i].w+1.));h+=e[i].z*k;q+=v[i].xy*k;}
 if(u.y>1.||u.y<0.){h=0.;q=vec2(0);c.r=0.;}
 o=vec4(clamp(h,-3.,3.),c.r,clamp(q,-90.,90.));}`;

/** Um retângulo por letra. Na tela, a letra que está na água é empurrada pelo toque. */
export const GLYPH_VS = `#version 300 es
layout(location=0)in vec4 a;layout(location=1)in vec4 uv;layout(location=2)in vec4 k;
uniform vec2 W;uniform sampler2D sim,wat;uniform float push;out vec2 q,c;flat out vec4 z;
void main(){vec2 s=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;c=s;q=mix(uv.xy,uv.zw,s*.5+.5);z=k;
 vec2 at=a.xy;if(push>0.){vec2 u=vec2(at.x/W.x,1.-at.y/W.y);at+=textureLod(sim,u,0.).ba*push*smoothstep(.5,.8,textureLod(wat,u,0.).a);}
 vec2 l=s*a.zw;float n=sin(k.x),m=cos(k.x);vec2 p=at+vec2(l.x*m-l.y*n,l.x*n+l.y*m);gl_Position=vec4(p.x/W.x*2.-1.,1.-p.y/W.y*2.,0,1);}`;

/** Máscara pequena: serve para a correnteza desviar do texto e para as gotas. */
export const MASK_FS = `#version 300 es
precision highp float;in vec2 q,c;flat in vec4 z;uniform sampler2D at;out vec4 o;
void main(){if(z.z<0.){float d=dot(c,c);if(d>1.)discard;float f=(1.-d)*(1.-d);o=vec4(0,0,f,f*(-z.z-1.));}else o=vec4(texture(at,q).r*z.y,0,0,0);}`;

/** Letra na nitidez da tela. A cor muda na margem exata da água. */
export const TEXT_FS = `#version 300 es
precision highp float;in vec2 q,c;flat in vec4 z;uniform sampler2D at,wat,inf;uniform vec2 px;uniform float D;uniform vec3 tex,ink,claro,cAc;out vec4 o;
void main(){float m=texture(at,q).r*z.y;if(m<.004)discard;vec2 u=gl_FragCoord.xy*px;float d=(texture(wat,u).a-.5)*16.,n=texture(inf,u).r;
 vec3 t=mix(mix(tex,cAc,z.z),mix(ink,claro,smoothstep(.45,.55,n)),clamp(d*D+.5,0.,1.));o=vec4(t*m,m);}`;

/** Leva a água para a tela e refaz a borda na nitidez da tela. */
export const SCREEN_FS = `#version 300 es
precision highp float;uniform sampler2D wat;uniform vec2 px;uniform float D,H,cont;uniform vec2 lim;uniform vec3 bg,ink,tex;out vec4 o;
void main(){vec2 u=gl_FragCoord.xy*px;vec4 w=texture(wat,u);float d=(w.a-.5)*16.,den=clamp(d*D+.5,0.,1.),y=H-gl_FragCoord.y/D;
 vec3 c=w.rgb;if(cont>.5)c=mix(ink,c,clamp((d-2.2)*D+.5,0.,1.));vec3 r=mix(bg,c,den);
 if(lim.x>0.)r=mix(r,mix(tex,ink,den),clamp(1.5-abs(y-lim.x),0.,1.)*step(y,lim.y));o=vec4(r,1);}`;

export const WATER_FS = `#version 300 es
precision highp float;precision highp sampler2D;
uniform vec2 W;uniform float D,T,H,sy,front;uniform sampler2D lin,sup,sim,txt;uniform vec4 poco;uniform float queda;
uniform vec3 agua,par,esp,cheia,ink,claro;layout(location=0)out vec4 o;layout(location=1)out vec4 o2;
float ha(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*7.13);}
float no(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(ha(i),ha(i+vec2(1,0)),f.x),mix(ha(i+vec2(0,1)),ha(i+vec2(1,1)),f.x),f.y);}
float smx(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return max(a,b)+h*h*k*.25;}
float aa(float d){return clamp(d*D+.5,0.,1.);}
void main(){
 vec2 g=gl_FragCoord.xy,uv=g/(W*D),p=vec2(g.x/D,H-g.y/D);
 vec4 s=texture(sim,uv);vec2 e=vec2(1)/vec2(textureSize(sim,0));
 vec2 gr=vec2(texture(sim,uv+vec2(e.x,0)).r-texture(sim,uv-vec2(e.x,0)).r,texture(sim,uv-vec2(0,e.y)).r-texture(sim,uv+vec2(0,e.y)).r);
 vec2 q=p-s.ba-gr*8.;float yd=q.y+sy;
 int nl=textureSize(lin,0).x-1;float f=clamp(q.y/H,0.,1.)*float(nl);int i=int(f),i2=min(i+1,nl);float ff=f-float(i);
 vec4 l=mix(texelFetch(lin,ivec2(i,0),0),texelFetch(lin,ivec2(i2,0),0),ff),m=mix(texelFetch(lin,ivec2(i,1),0),texelFetch(lin,ivec2(i2,1),0),ff);
 float px=0.,dp=-1e4;
 // o nível desce um pouco além do fim da cena, até as margens da próxima abrirem
 if(poco.w>.5&&p.y<=poco.y+H*4.5/float(nl)){float u=clamp(q.x/W.x,0.,1.)*255.;int j=int(u);px=mix(texelFetch(sup,ivec2(j,0),0).r,texelFetch(sup,ivec2(min(j+1,255),0),0).r,u-float(j));dp=q.y-px;}
 vec4 tm=texture(txt,uv);float gt=(tm.b-.46)*22.;
 // longe da água não há nada para desenhar
 float perto=max(max(min(q.x-l.x,l.y-q.x),min(q.x-l.z,l.w-q.x)),max(dp,gt));
 if(perto<-64.||p.y>front+90.){o=vec4(agua,0);o2=vec4(0);return;}
 int j1=max(i-3,0),j2=min(i+3,nl);float k0=(texelFetch(lin,ivec2(j2,0),0).x-texelFetch(lin,ivec2(j1,0),0).x)*float(nl)/(float(j2-j1)*H),i0=1./(1.+k0*k0*.8);
 float am=m.y;vec2 fl=vec2(q.x,yd-T*46.)/58.;float n1=no(fl*.55+vec2(3.1,0)),n2=no(fl+vec2(n1*1.6,n1*1.1));
 float junto=1.-smoothstep(0.,am*2.+1.,abs(l.z-l.y));vec2 inc=m.zw;float am2=am*min(inc.x,inc.y);
 float b=(n2-.5)*2.1*min(am,20.)*junto*inc.x,mn=(no(vec2(yd/85.,T*.16))-.5)*min(am,18.)*.9+(no(vec2(yd/31.,9.+T*.3))-.5)*4.,ma=mn*i0,mg=mn*inc.y;
 vec2 re=sqrt(inc);float d1=min((q.x-l.x+ma)*sqrt(i0),(l.y+b-q.x)*re.x),d2=min((q.x-l.z-b)*re.x,(l.w+mg-q.x)*re.y),dr=smx(d1,d2,mix(16.,8.,junto));
 float d=smx(dr,dp,34.);d=max(d,gt);
 d=min(d,front-p.y+(n1-.5)*70.+(no(vec2(p.x/19.,T*2.))-.5)*22.);
 // a queda continua dentro da água: afina, se desfaz e some, sem linha de corte
 float fundo=max(dp,0.),m1=max((l.y-l.x+b+ma)*.5,1.),m2=max((l.w-l.z+mg-b)*.5,1.),e1=(q.x-l.x+ma)/m1-1.,e2=(q.x-l.z-b)/m2-1.;
 float pl=mix(dr,max(m1*.5*(1.-e1*e1)-fundo*clamp(m1/115.,.21,1.5),m2*.5*(1.-e2*e2)-fundo*clamp(m2/115.,.21,1.5)),smoothstep(0.,10.,dp))+(n2-.5)*(10.+fundo*.34)*smoothstep(0.,26.,dp)+(no(vec2(q.x/13.,(yd-T*90.)/34.))-.5)*14.*smoothstep(0.,40.,dp);
 float tem=step(-900.,dp),rio=mix(1.,aa(pl),tem),alto=tem*aa(poco.x-p.y)*(1.-rio);
 float seg=aa(d2-d1);vec3 rc=mix(agua,mix(par,esp,m.x),seg),c=mix(mix(agua,cheia,alto),rc,rio);seg*=rio;float ep=seg*m.x;
 // correnteza: riscos que seguem as margens e desviam do texto
 float tb=textureLod(txt,uv,3.2).r;
 float lg=seg>.5?(q.x-l.z-(n1-.5)*am2)/max(l.w-l.z,1.):(q.x-l.x)/max(l.y+(n1-.5)*am2-l.x,1.),lw=seg>.5?l.w-l.z:l.y-l.x;
 float ps=lg*sqrt(max(lw,1.))*.62+tb*1.5+(n1-.5)*.5,an=yd,some=1.;
 if(tem>.5){float naq=rio;some=smoothstep(1.,16.,abs(pl))*mix(1.,smoothstep(8.,46.,dp),1.-naq);
  if(naq<.5){ps=(q.y-mix(poco.x,px,exp(-fundo/90.)))/25.+(no(vec2(q.x/210.-T*.08,q.y/120.))-.5)*1.3+tb*1.1;an=q.x*.8-T*14.;}else some*=1.-smoothstep(20.,90.,dp);
  some*=smoothstep(0.,60.,poco.y-p.y);}
 else if(poco.w>.5)some=smoothstep(0.,60.,p.y-poco.y);
 float fw=fwidth(ps)*D,id=floor(ps),ln=abs(fract(ps)-.5)/max(fw,1e-4),cr=no(vec2(id*7.31,(an-T*(58.+22.*ha(vec2(id,2.))))/88.));
 float gros=smoothstep(.46,.86,cr)*2.1;if(fw>.6)gros=0.;float risco=clamp(gros-ln+.5,0.,1.)*step(.05,gros)*(1.-ep*.85)*some;
 float esc=step(.5,seg*(1.-m.x));c=mix(c,mix(ink,claro,esc),risco*mix(.24,.30,esc)*(1.-smoothstep(.015,.11,tb)*.8));
 // bolhas do supérfluo
 if(ep>.5){vec2 z=vec2(q.x,yd+T*9.)/38.,w=floor(z);float r=.1+.24*ha(w+7.);vec2 ce=vec2(.36+.28*ha(w),.36+.28*ha(w+3.));float dd=abs(length(fract(z)-ce)-r)*38.;c=mix(c,ink,clamp(1.6-dd,0.,1.)*.2*step(.3,ha(w+11.)));}
 // espuma onde o rio bate no nível
 if(tem>.5&&queda>0.){float qd=length(vec2((q.x-poco.z)*.55,dp-10.));float an2=qd/13.-T*1.6;float an3=abs(fract(an2)-.5)*13.;c=mix(c,vec3(1),clamp(1.5-an3,0.,1.)*step(.52,no(vec2(q.x/15.+T,floor(an2)*3.7)))*smoothstep(queda*1.5,queda*.5,qd)*step(2.,dp)*.55);}
 if(gt>0.&&dp<0.)c=mix(agua,mix(cheia,esp,step(1.5,tm.a/max(tm.b,.01))),step(.5,tm.a/max(tm.b,.01)));
 // luz em degraus nas ondas do toque
 float lu=dot(gr,vec2(-.7,-.7));c=mix(c,vec3(1),smoothstep(.030,.036,lu)*.34);c=mix(c,ink,smoothstep(.030,.036,-lu)*.2);
 // espuma na margem
 float mb=no(vec2((q.x+yd)/26.,T*.5))*5.+1.;c=mix(c,vec3(1),clamp(1.2-abs(d-6.5),0.,1.)*step(3.4,mb)*(1.-alto)*.6*(1.-seg*.5));
 o=vec4(c,clamp(d/16.+.5,0.,1.));o2=vec4(seg*(1.-m.x),0,0,1);}`;
