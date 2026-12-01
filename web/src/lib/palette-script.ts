// Sem "use client": o layout (componente de servidor) importa o script daqui.
export const PALETTE_KEY = "ac-palette";

/** Roda no <head> antes da pintura, para não piscar a paleta padrão. */
export const PALETTE_SCRIPT = `try{var p=localStorage.getItem("${PALETTE_KEY}");if(p&&p!=="gold")document.documentElement.dataset.palette=p}catch(e){}`;
