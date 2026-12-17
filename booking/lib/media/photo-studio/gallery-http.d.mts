import {createGalleryCopies,type CopyScope} from './gallery-copy.mjs';
type Target={propertyId:string;bookingId:string;sourceId:string};
export function galleryCopiesRoute(deps:{
 copies:ReturnType<typeof createGalleryCopies>;
 resolveScope(req:Request,target:Target):Promise<{scope:CopyScope;sessionId:string}|null>;
 sameOrigin(req:Request):Promise<boolean>;
}):(req:Request,target:Target&{mode:string})=>Promise<Response>;
