export function calcularTempoRestante(baseMs:number,marcoMs:number,agoraMs:number,ativo:boolean):number{return Math.max(0,baseMs-(ativo?Math.max(0,agoraMs-marcoMs):0));}
export function aplicarIncremento(restanteMs:number,incrementoSegundos:number):number{return Math.max(0,restanteMs)+Math.max(0,incrementoSegundos)*1000;}
