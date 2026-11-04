// Update a posed model and its displayed attachments. Hidden weapon models
// remain attached for asset preparation, but do not need per-frame bone walks.
// Calling this on a hidden weapon explicitly still updates its own skeleton,
// as required when computing an authored stow marker before making it visible.
export function updateModelWorld(root){
 root.updateWorldMatrix(true,false);
 for(const child of root.children)if(child.visible||child.isBone)child.updateMatrixWorld(true);
}
