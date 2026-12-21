import {spawn} from 'node:child_process'

const encode=String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($source)
$source.Position = 0
$image = [Drawing.Image]::FromStream($source)
$bitmap = [Drawing.Bitmap]::new($image.Width, $image.Height, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([Drawing.Color]::White)
$graphics.DrawImageUnscaled($image, 0, 0)
$codec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$settings = [Drawing.Imaging.EncoderParameters]::new(1)
$settings.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality, [long]95)
$output = [IO.MemoryStream]::new()
$bitmap.Save($output, $codec, $settings)
$output.WriteTo([Console]::OpenStandardOutput())
`

export function encodeJpeg(png){
 return new Promise((resolve,reject)=>{
  const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(encode,'utf16le').toString('base64')],{
   windowsHide:true,stdio:['pipe','pipe','ignore'],signal:AbortSignal.timeout(120_000),
  })
  const chunks=[]
  child.stdout.on('data',chunk=>chunks.push(chunk))
  child.stdin.on('error',reject)
  child.once('error',reject)
  child.once('close',code=>{
   const jpeg=Buffer.concat(chunks)
   if(code!==0||jpeg[0]!==0xff||jpeg[1]!==0xd8||jpeg.at(-2)!==0xff||jpeg.at(-1)!==0xd9)reject(Error('Windows could not encode the JPG copy.'))
   else resolve(jpeg)
  })
  child.stdin.end(png)
 })
}
