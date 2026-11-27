const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('yantaiFiles',Object.freeze({
 saveTemplate:format=>ipcRenderer.invoke('files:save-template',String(format)),
 saveProjectExcel:rows=>ipcRenderer.invoke('files:save-project-excel',rows),
 backupAction:operation=>ipcRenderer.invoke('workspace:backup-action',String(operation)),
 pickImport:()=>ipcRenderer.invoke('files:pick-import'),
 attachImport:token=>ipcRenderer.invoke('files:attach-import',String(token)),
 discardImport:token=>ipcRenderer.invoke('files:discard-import',String(token)),
 pick:()=>ipcRenderer.invoke('files:pick'),
 link:name=>ipcRenderer.invoke('files:link',String(name)),
 open:fileId=>ipcRenderer.invoke('files:open',String(fileId))
}));
