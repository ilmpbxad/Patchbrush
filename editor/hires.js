export const standaloneLatentUpscaler='Latent (bilinear)'

export const maxHiresSide=4096, maxHiresPixels=8_388_608

export function fitHiresDimensions(width,height,scale) {
 const factor=Math.min(scale,maxHiresSide/width,maxHiresSide/height,Math.sqrt(maxHiresPixels/(width*height)))
 const align=value=>Math.max(64,Math.floor(value/8)*8)
 return {width:align(width*factor),height:align(height*factor)}
}

export function extrasDimensions(width,height,settings){
 const scale=Number(settings.hiresScale), w=Number(settings.hiresWidth), h=Number(settings.hiresHeight)
 if(![settings.hiresScale,settings.hiresWidth,settings.hiresHeight].every(value=>typeof value==='string'&&value.trim())||
    !(width>0&&height>0&&scale>=1&&scale<=8)||(w===0)!==(h===0))return null
 const factor=w?Math.max(w/width,h/height):scale
 const expanded={width:Math.ceil(width*factor),height:Math.ceil(height*factor)}
 const output=w&&settings.extrasCrop==='on'?{width:w,height:h}:expanded
 if(Object.values(output).some(value=>!Number.isInteger(value)||value<1||value>maxHiresSide)||
    expanded.width*expanded.height>maxHiresPixels||Math.max(expanded.width,expanded.height)>maxHiresSide)return null
 return output
}
export function hiresDimensions(width,height,settings) {
 const scale=Number(settings.hiresScale)
 const w=Number(settings.hiresWidth), h=Number(settings.hiresHeight)
 if (![settings.hiresScale,settings.hiresWidth,settings.hiresHeight].every(value=>typeof value==='string'&&value.trim()) ||
     !(width>0&&height>0&&scale>=1&&scale<=4) || (w===0)!==(h===0)) return null
 const align = value => Math.max(64,Math.round(value/8)*8)
 const result = {width:w||align(width*scale),height:h||align(height*scale)}
 return Object.values(result).every(value=>Number.isInteger(value)&&value>=64&&value<=maxHiresSide&&value%8===0) &&
  result.width*result.height<=maxHiresPixels ? result : null
}
