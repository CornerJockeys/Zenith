// Workers with older compatibility dates reject redirect:"error" before sending.
// Manual mode never follows Location; reject all 3xx responses explicitly.
export async function fetchWithoutRedirect(fetcher,url,init){
 const response=await fetcher(url,{...init,redirect:"manual"});
 if(response.status>=300&&response.status<400){
  if(response.body)await response.body.cancel();
  throw new TypeError("upstream_redirect_rejected");
 }
 return response;
}
