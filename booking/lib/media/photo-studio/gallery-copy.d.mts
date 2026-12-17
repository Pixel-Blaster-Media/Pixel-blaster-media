export type CopyScope={organizationId:string;bookingId:string;propertyId:string;releaseId:string;actorId:string;sourceId:string};
export type CopyLabel='virtually staged'|'AI edited';
export type CopyMode='stage'|'declutter';
export type CopyEntry={sourceId:string;mode:CopyMode};
export type CopyStore={
 putIfAbsent(key:string,bytes:Buffer):Promise<'written'|'exists'>;
 read(key:string,max:number):Promise<Buffer|null>;
 list(prefix:string,max:number):Promise<string[]>;
};
export const MAX_BYTES:number;
export const RECEIPT_SECONDS:number;
export const ROOM_RECEIPT_SECONDS:number;
export function sha(bytes:Buffer):string;
export function createGalleryCopies(deps:{delivery?:boolean;secret:Buffer;store:CopyStore;now?:()=>number}):{
 issue(args:{scope:CopyScope;sessionId:string;bytes:Buffer;label:CopyLabel;room?:string}):string;
 isRoomReference(args:{scope:CopyScope;sessionId:string;bytes:Buffer;receipt:string;room:string}):boolean;
 save(args:{scope:CopyScope;sessionId:string;bytes:Buffer;receipt:string|null;reviewed:boolean;expectedLabel:CopyLabel}):Promise<{kind:'saved';label:CopyLabel}|{kind:'invalid'|'slot_used'|'not_reviewed'}>;
 read(scope:CopyScope,label:CopyLabel):Promise<Buffer|null>;
 list(scope:Omit<CopyScope,'sourceId'>,allowedSourceIds:string[]):Promise<CopyEntry[]>;
};
