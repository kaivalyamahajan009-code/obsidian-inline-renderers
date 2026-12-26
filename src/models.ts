import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

export async function loadModel(ext:string,buffer:ArrayBuffer):Promise<THREE.Object3D>{
  if(ext==="glb"||ext==="gltf"){
    const manager=new THREE.LoadingManager();
    manager.setURLModifier(url=>{
      if(/^(data:|blob:)/i.test(url)) return url;
      throw new Error("Use a GLB or glTF with embedded textures and buffers.");
    });
    const model=await new GLTFLoader(manager).parseAsync(buffer,"");
    return model.scene;
  }
  if(ext==="obj") return new OBJLoader().parse(new TextDecoder().decode(buffer));
  if(ext!=="stl" && ext!=="ply") throw new Error("Expected a GLB, glTF, OBJ, STL or PLY model.");
  const geometry=ext==="stl"?new STLLoader().parse(buffer):new PLYLoader().parse(buffer);
  const vertexColors=geometry.hasAttribute("color");
  if(ext==="ply" && !geometry.index) {
    return new THREE.Points(geometry,new THREE.PointsMaterial({size:2, sizeAttenuation:false,vertexColors}));
  }
  if(!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
  return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    color:vertexColors?0xffffff:0x9caec4,roughness:0.58,side:THREE.DoubleSide,vertexColors
  }));
}
function dispose(object:THREE.Object3D) {
  object.traverse(child=>{
    if(!(child instanceof THREE.Mesh || child instanceof THREE.Points || child instanceof THREE.Line)) return;
    child.geometry.dispose();
    for(const material of [child.material].flat()) {
      for(const item of Object.values(material)){
        if(item instanceof THREE.Texture){
          item.dispose();
          item.source.data?.close?.();
        }
      }
      material.dispose();
    }
  });
}
export async function renderModel(host:HTMLElement,ext:string,buffer:ArrayBuffer,signal:AbortSignal){
  const object=await loadModel(ext,buffer);
  if(signal.aborted){dispose(object);return;}
  const scene=new THREE.Scene();
  scene.add(object);
  let renderer:THREE.WebGLRenderer|undefined, controls:OrbitControls|undefined, observer:ResizeObserver|undefined;
  function release(){
    observer?.disconnect(); controls?.dispose(); dispose(object);
    renderer?.dispose(); renderer?.forceContextLoss(); renderer?.domElement.remove();
  }
  try {
    const sphere=new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
    const radius=sphere.radius;
    if(!(radius>0 && Number.isFinite(radius))) throw new Error("This file has no visible geometry.");
    object.position.sub(sphere.center);
    const camera=new THREE.PerspectiveCamera(36,1,radius/1000,radius*200);
    camera.position.set(1,0.65,1.75).normalize().multiplyScalar(radius*3.6);
    const key=new THREE.DirectionalLight(0xfff8ef,2.6);
    key.position.set(3,5,4);
    scene.add(key,new THREE.HemisphereLight(0xffffff,0x858fb2,1.7));
    const canvas=host.appendChild(host.ownerDocument.createElement("canvas"));
    canvas.className="ir-model";
    canvas.setAttribute("aria-label","3D model. Drag to rotate and scroll to zoom.");
    const view=renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
    view.setPixelRatio(Math.min(2,host.ownerDocument.defaultView?.devicePixelRatio??1));
    const orbit=controls=new OrbitControls(camera,canvas);
    orbit.minDistance=radius*0.06;
    orbit.maxDistance=radius*60;
    const draw=()=>view.render(scene,camera);
    orbit.addEventListener("change",draw);
    const resize=()=>{
      if(!canvas.clientWidth||!canvas.clientHeight) return;
      view.setSize(canvas.clientWidth,canvas.clientHeight,false);
      camera.aspect=canvas.clientWidth/canvas.clientHeight;
      camera.updateProjectionMatrix();
      draw();
    };
    observer=new ResizeObserver(resize); observer.observe(canvas); resize();
    signal.addEventListener("abort",release,{once:true});
  } catch(e) {release();throw e;}
}
