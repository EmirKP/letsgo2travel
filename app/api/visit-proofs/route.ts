import { requireAuthenticatedUser } from "@/lib/authenticated-user";
import { visitCommand } from "@/lib/visit-proof";

export const dynamic="force-dynamic";
const send=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const fail=(code:string,status:number)=>send({error:"Visit verification unavailable",code},status);

async function handle(request:Request,write:boolean) {
  try {
    const auth=await requireAuthenticatedUser(request);
    if (!auth.ok) return auth.response;
    let command: Awaited<ReturnType<typeof visitCommand>> | {p_action:"list"} = {p_action:"list"};
    if (write) {
      if (Number(request.headers.get("content-length"))>1024) return fail("SIZE",413);
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return fail("TYPE",415);
      const data=await request.text();
      if (data.length>1024) return fail("SIZE",413);
      let body:unknown;
      try { body=JSON.parse(data); } catch { return fail("INPUT",400); }
      command=await visitCommand(body,request.headers.get("x-vercel-ip-country"));
      if (!command) return fail("CHECK",422);
    }
    const result=await auth.supabase.rpc("visit_proof",{...command,p_user:auth.user.id});
    if (result.error) {
      const message=result.error.message;
      if (message==="too_many") return fail("WAIT",429);
      if (message==="expired" || message==="invalid") return fail("RETRY",409);
      return fail("SERVICE",503);
    }
    return send(result.data);
  } catch { return fail("SERVICE",503); }
}

export const GET=(request:Request)=>handle(request,false);
export const POST=(request:Request)=>handle(request,true);
