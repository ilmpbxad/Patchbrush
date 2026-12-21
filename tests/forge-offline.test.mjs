// In-process test doubles only. Never open a socket or contact Forge.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { standaloneLatentUpscaler } from '../editor/hires.js';
import { softInpaintingFields } from "../editor/commands.js";
import { planRecipe } from "../editor/image-recipe.js";

const responses = new Map([
  ["/sdapi/v1/sd-models", [{ title: "Fixture checkpoint" }]],
  ["/sdapi/v1/sd-modules", [{ model_name: "fixture-vae.safetensors" }]],
  ["/sdapi/v1/samplers", [{ name: "Fixture sampler" }]],
  ["/sdapi/v1/schedulers", [{ name: "Fixture scheduler" }]],
  ["/sdapi/v1/options", { sd_model_checkpoint: "Fixture checkpoint" }],
  ["/config", { components:Object.entries({
    hr_checkpoint:"Fixture checkpoint",hr_sampler:"Fixture sampler",hr_scheduler:"Fixture scheduler",
    hires_prompt:"Configured second pass",hires_neg_prompt:"",
  }).map(([elem_id,value])=>({props:{elem_id,value}})) }],
  ["/sdapi/v1/img2img", { images: ["fixture-image"] }],
  ["/sdapi/v1/upscalers", [{name:"Lanczos"}]],
  ["/sdapi/v1/latent-upscale-modes", [{name:"Latent"}]],
  ["/sdapi/v1/extra-single-image", {image:"upscaled-image"}],
  ["/sdapi/v1/txt2img", { images: ["text-image"],info:{index_of_first_image:0,all_seeds:[12]} }],
  ["/sdapi/v1/script-info", [{
    name: "soft inpainting", is_alwayson: true, is_img2img: true,
    args: [{ label: "Soft inpainting", value: false },...softInpaintingFields.map(({label,min,max,value}) =>
      ({label,minimum:min,maximum:max,value}))],
  }]],
  ["/sdapi/v1/progress?skip_current_image=false",
    { progress: 0.5, state: { job_count: 1, sampling_step: 2 }, current_image: "iVBORw0KGgo" }],
  ["/sdapi/v1/interrupt", {}],
]);
let requestBody, upscaleBody;
globalThis.fetch = async (address, options) => {
  const { pathname, search } = new URL(address);
  const key = pathname + search;
  assert.ok(responses.has(key), "Unexpected request in offline Forge fixture");
  if (pathname.endsWith("/extra-single-image")) upscaleBody=JSON.parse(options.body);
  if (pathname.endsWith("/img2img") || pathname.endsWith("/txt2img")) {
    assert.equal(options.method, "POST");
    requestBody = JSON.parse(options.body);
  }
  return { ok: true, json: async () => responses.get(key) };
};

const source = process.argv[2] || "providers/forge.mjs";
const forge = await import(pathToFileURL(resolve(source)).href);
assert.equal((await forge.capabilities()).activeCheckpoint, "Fixture checkpoint");
const capabilities=await forge.capabilities();
assert.equal(capabilities.softInpainting,true);
assert.deepEqual(
  [capabilities.defaults.generation.hiresCheckpoint,capabilities.defaults.generation.hiresSampler,
   capabilities.defaults.generation.hiresScheduler,capabilities.defaults.generation.hiresPrompt],
  ["Fixture checkpoint","Fixture sampler","Fixture scheduler","Configured second pass"],
);
assert.equal(await forge.generate({ width: 32, height: 16, image: "image", mask: "mask", settings: {} }), "fixture-image");
assert.equal(requestBody.width, 32);
assert.equal(requestBody.height, 16);
assert.equal(requestBody.n_iter, 1);
assert.equal(requestBody.batch_size, 1);
assert.equal(requestBody.mask, "mask");
assert.equal(requestBody.save_images, false);
assert.equal(requestBody.alwayson_scripts, undefined);
const created = await forge.createResult({ width:832,height:1216,settings:{count:"2",batchSize:"3",prompt:"A landscape",seed:"-1"} });
assert.equal(created.image,"text-image");
assert.equal(created.candidates[0].effective.seed,12);
assert.equal(requestBody.enable_hr,false);
assert.equal(requestBody.n_iter,2);
assert.equal(requestBody.batch_size,3);
assert.equal(requestBody.save_images,false);
assert.equal(requestBody.init_images,undefined);
assert.equal(requestBody.mask,undefined);
assert.ok(forge.validTextBatch({count:String(forge.textBatchLimits.count),batchSize:"1"}));
assert.ok(forge.validTextBatch({count:"1",batchSize:String(forge.textBatchLimits.batchSize)}));
assert.equal(forge.validTextBatch({count:String(forge.textBatchLimits.count+1),batchSize:"1"}),false);
assert.equal(forge.validTextBatch({count:"1",batchSize:String(forge.textBatchLimits.batchSize+1)}),false);
const hires={width:256,height:192,image:"source-image",settings:{
  hiresEnabled:"on",hiresScale:"1.5",hiresWidth:"0",hiresHeight:"0",hiresSteps:"8",
  hiresUpscaler:"Latent",hiresCfg:"4",hiresDistilledCfg:"3",hiresDenoise:"0.35",count:"2",
}};
assert.deepEqual((await forge.capabilities()).upscalers,{pixel:["Lanczos"],standaloneLatent:[standaloneLatentUpscaler],native:["Latent","Lanczos"]});
await forge.createResult(hires);
assert.deepEqual([requestBody.width,requestBody.height,requestBody.hr_resize_x,requestBody.hr_resize_y],[256,192,384,288]);
assert.equal(requestBody.enable_hr,true);
assert.equal(requestBody.hr_second_pass_steps,8);
assert.deepEqual(requestBody.hr_additional_modules,["Use same choices"]);
assert.equal(requestBody.hr_checkpoint_name,undefined);
assert.equal(requestBody.hr_sampler_name,undefined);
assert.equal(requestBody.hr_scheduler,undefined);
assert.equal(requestBody.hr_prompt,"");
assert.deepEqual(capabilities.hiresModules,["fixture-vae.safetensors"]);
const recipe={settings:{},hiresModules:["fixture-vae"]};
const destination={ snapshot:()=>({settings:{hiresModules:""},choices:{hiresModules:capabilities.hiresModules}}), accepts:()=>true };
const {apply,skipped}=planRecipe(recipe,destination,"txt2img");
assert.deepEqual(skipped,[]);
assert.deepEqual(apply,[["hiresModules",'["fixture-vae.safetensors"]']]);
assert.deepEqual(planRecipe({...recipe,hiresModules:["missing-vae"]},destination,"txt2img").skipped,["Hires module missing-vae"]);
await forge.createResult({...hires,settings:{...hires.settings,hiresWidth:"512",hiresModules:apply[0][1]}});
assert.deepEqual([requestBody.hr_resize_x,requestBody.hr_resize_y],[512,384]);
assert.deepEqual(requestBody.hr_additional_modules,["fixture-vae.safetensors"]);
await forge.createResult({...hires,settings:{...hires.settings,hiresModules:"[]"}});
assert.deepEqual(requestBody.hr_additional_modules,[]);
await assert.rejects(forge.createResult({...hires,settings:{...hires.settings,hiresModules:'["missing-vae.safetensors"]'}}),/unavailable in Forge/);
await forge.createResult({...hires,settings:{...hires.settings,
  hiresCheckpoint:"Fixture checkpoint",hiresSampler:"Euler",hiresScheduler:"simple",
  hiresPrompt:"(sharp edges:1.2) BREAK fine grain",hiresNegative:"soft edges",
}});
assert.deepEqual(
  [requestBody.hr_checkpoint_name,requestBody.hr_sampler_name,requestBody.hr_scheduler,requestBody.hr_prompt,requestBody.hr_negative_prompt],
  ["Fixture checkpoint","Euler","simple","(sharp edges:1.2) BREAK fine grain","soft edges"],
);
await forge.createResult({...hires,settings:{...hires.settings,hiresEnabled:"off",hiresPrompt:"do not send"}});
assert.equal(requestBody.enable_hr,false);
assert.equal(requestBody.hr_prompt,undefined);
await forge.refineResult({...hires,settings:{...hires.settings,hiresUpscaler:"Lanczos"}},()=>false);
assert.equal(upscaleBody.upscaler_1,"Lanczos");
assert.deepEqual([upscaleBody.upscaling_resize_w,upscaleBody.upscaling_resize_h],[384,288]);
assert.deepEqual(requestBody.init_images,["upscaled-image"]);
assert.deepEqual([requestBody.width,requestBody.height,requestBody.n_iter,requestBody.steps],[384,288,2,8]);
assert.equal(requestBody.mask,undefined);
assert.equal(await forge.refineResult(hires,()=>true),undefined);
upscaleBody=undefined;
await forge.refineResult({...hires,settings:{...hires.settings,hiresUpscaler:standaloneLatentUpscaler}},()=>false);
assert.equal(upscaleBody,undefined);
assert.equal(requestBody.resize_mode,3);
assert.deepEqual(requestBody.init_images,["source-image"]);
assert.deepEqual([requestBody.width,requestBody.height,requestBody.denoising_strength],[384,288,0.35]);
assert.equal(requestBody.save_images,false);
const extras=await forge.upscaleResult({image:"source-image",settings:{
 hiresWidth:"384",hiresHeight:"288",hiresScale:"1.5",extrasCrop:"on",hiresUpscaler:"Lanczos",extrasSecond:"Nearest",extrasMix:"0.4",
}});
assert.equal(extras.candidates[0].kind,"sample");
assert.deepEqual([upscaleBody.resize_mode,upscaleBody.upscaler_1,upscaleBody.upscaler_2,upscaleBody.extras_upscaler_2_visibility],[1,"Lanczos","Nearest",0.4]);
await forge.img2imgResult({width:384,height:288,image:"source-image",settings:{
  count:"2",batchSize:"1",resizeMode:"2",denoise:"0.42",
}});
assert.equal(requestBody.mask,undefined);
assert.deepEqual(requestBody.init_images,["source-image"]);
assert.deepEqual([requestBody.width,requestBody.height,requestBody.resize_mode,requestBody.denoising_strength,requestBody.n_iter],[384,288,2,0.42,2]);
await forge.generate({ width: 32, height: 16, image: "image", mask: "mask", settings: {
  softInpaint: "on", ...Object.fromEntries(softInpaintingFields.map(({name,value})=>[name,String(value)])),
} });
assert.deepEqual(requestBody.alwayson_scripts, { "soft inpainting": { args: [true,1,.5,4,0,.5,2] } });
responses.set("/sdapi/v1/script-info", []);
assert.equal((await forge.capabilities()).softInpainting, false);
await assert.rejects(() => forge.generate({ settings: { softInpaint:"on" } }), /supported Soft Inpainting controls/);
assert.deepEqual(await forge.preview(), { fraction: 0.5, image: "data:image/png;base64,iVBORw0KGgo" });
assert.deepEqual(await forge.interrupt(), {});
responses.set("/sdapi/v1/img2img", {});
await assert.rejects(() => forge.generate({ width: 32, height: 16, settings: {} }), /no candidate image/);
console.log("Offline Forge provider fixture passed.");
