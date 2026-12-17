"""One-off Apple distribution of the iOS 1.4.3 release. No API data in artifacts."""
import json
import logging
import os
from pathlib import Path
import re
import shlex
import shutil
import sys
import time

APP = "6798807237"
BUNDLE = "tr.com.letsgo2travel.app"
V = "1.4.3"
BASE = "https://api.appstoreconnect.apple.com/v1"
BUILD = "123"
PREFIX = "/apps/" + APP
NOTES = {"tr": "tr-TR", "en-US": "en-US"}
DONE = {"WAITING_FOR_REVIEW", "IN_REVIEW", "ACCEPTED", "READY_FOR_DISTRIBUTION",
        "PENDING_APPLE_RELEASE", "PROCESSING_FOR_DISTRIBUTION", "PENDING_DEVELOPER_RELEASE"}
REVIEW = Path("store/apple/app-review-143.txt")
stage = "start"

def log(*args):
    print("L2T143", *args, flush=True)

def check(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def session():
    logging.disable(logging.CRITICAL)
    try:
        from codemagic.apple.app_store_connect import AppStoreConnectApiClient
        from codemagic.tools.app_store_connect.arguments import Types
    except ImportError:
        entry = Path(shutil.which("app-store-connect"))
        line = entry.open(encoding="utf-8").readline(512).strip()
        check(line.startswith("#!") and not os.getenv("L2T_ASC_REEXEC"), "SDK missing")
        parts = shlex.split(line[2:])
        py = shutil.which(parts[1]) if Path(parts[0]).name == "env" else parts[0]
        check(py and re.fullmatch(r"python[\d.]*", Path(py).name) and Path(py).is_file(), "SDK runtime missing")
        os.environ["L2T_ASC_REEXEC"] = "1"
        os.execv(py, [py, str(Path(__file__).resolve()), *sys.argv[1:]])
    keys = [k.from_environment_variable_default().value for k in (
        Types.KeyIdentifierArgument, Types.IssuerIdArgument, Types.PrivateKeyArgument)]
    return AppStoreConnectApiClient(*keys, log_requests=False, unauthorized_request_retries=0,
        server_error_retries=0, enable_jwt_cache=False).session

def api(path, method="GET", params=None, data=None, optional=False):
    global stage
    check(re.fullmatch(r"/[a-zA-Z0-9/-]+",path), "bad resource")
    stage = method + " " + path
    resp = transport.request(method, BASE+path, params=params,
        json={"data":data} if data is not None else None, allow_redirects=False, timeout=40)
    if optional and resp.status_code==404 and method=="GET":
        return None
    if resp.status_code not in (200, 201, 204):
        log(stage,"HTTP",resp.status_code)
        for err in resp.json().get("errors",[])[:6]:
            code = str(err.get("code",""))
            pointer = str(err.get("source",{}).get("pointer",""))
            if re.fullmatch(r"[\w./-]*",code+pointer):
                log("error",code,pointer[:120])
            for issue in err.get("meta",{}).get("associatedErrors",{}).values():
                for sub in issue[:5]:
                    log("associated error",re.sub(r"[^A-Z0-9_.]","",str(sub.get("code","")))[:100])
        raise RuntimeError("Apple request rejected")
    return resp.json() if resp.status_code!=204 else {}

def listing(path,**params):
    r=api(path,params=params)
    check(not r.get("links",{}).get("next"),"more records than expected")
    return r["data"]

def rel(typ,ident):
    return {"data":{"type":typ,"id":ident}}

def write(kind, ident=None, attrs=None, links=None):
    payload={"type":kind}
    if ident: payload["id"]=ident
    if attrs: payload["attributes"]=attrs
    if links: payload["relationships"]=links
    return api("/"+kind+("/"+ident if ident else ""), "PATCH" if ident else "POST", data=payload).get("data")

def attr(record):
    return record["attributes"]

def buildid(ver):
    r=api(ver+"/relationships/build",optional=True)
    return ((r or {}).get("data") or {}).get("id")

def findbuild():
    check(BUILD.isdigit() and int(BUILD)>117, "unconfirmed production number")
    q={"filter[app]":APP, "filter[preReleaseVersion.platform]":"IOS","filter[preReleaseVersion.version]":V,"filter[version]":BUILD}
    for _ in range(24):
        found=listing("/builds",**q)
        check(len(found)<=1,"build ambiguous")
        if not found or attr(found[0])["processingState"]=="PROCESSING":
            log("Processing build",BUILD)
            time.sleep(18)
            continue
        b=found[0]
        a=attr(b)
        log("Apple build",V,a["version"],a["processingState"],a.get("buildAudienceType"))
        check(a["version"]==BUILD and a["processingState"]=="VALID" and not a["expired"]
            and a.get("buildAudienceType")=="APP_STORE_ELIGIBLE","build not eligible")
        if a.get("usesNonExemptEncryption") is None:
            import plistlib
            info=plistlib.loads(Path("ios/App/App/Info.plist").read_bytes())
            check(info.get("ITSAppUsesNonExemptEncryption") is False,"encryption information needed")
            a=attr(write("builds",b["id"],{"usesNonExemptEncryption":False}))
        check(a.get("usesNonExemptEncryption") is False,"verify encryption")
        return b["id"]
    raise RuntimeError("build still processing")

def locales(ver):
    records=listing(ver+"/appStoreVersionLocalizations",limit=50)
    return {attr(r)["locale"]:r for r in records}

def screenshots(loc):
    path="/appStoreVersionLocalizations/"+loc["id"]+"/appScreenshotSets"
    payload=api(path,params={"include":"appScreenshots","limit[appScreenshots]":10,"limit":50})
    check(not payload.get("links",{}).get("next"),"unexpected screenshot pagination")
    result={}
    for r in payload["data"]:
        shots=r["relationships"]["appScreenshots"]["data"]
        if shots: result[attr(r)["screenshotDisplayType"]]=len(shots)
    return result

def prepare(old,ver):
    previous=locales(old)
    current=locales(ver)
    check("tr" in previous and set(previous)==set(current) and set(current)<=set(NOTES),"check locale list")
    for code,loc in current.items():
        text=json.loads(Path("store/apple/metadata/"+NOTES[code]+".json").read_text(encoding="utf-8"))["whatsNew"]
        check(50<=len(text)<=4000,"invalid release notes")
        attrs=attr(loc)
        check(all(attrs.get(k) for k in ("description","supportUrl","keywords")),"missing store metadata")
        if attrs.get("whatsNew")!=text:
            check(not attrs.get("whatsNew") or attrs["whatsNew"]==attr(previous[code]).get("whatsNew"),"preserve draft release notes")
            write("appStoreVersionLocalizations",loc["id"],{"whatsNew":text})
        check(attr(locales(ver)[code])["whatsNew"]==text,"release notes readback")
        expected=screenshots(previous[code])
        present=screenshots(loc)
        log("Verified notes",code,len(text),"screenshots",present)
        check(present==expected and (code!="tr" or sum(present.values())>=16),"check inherited screenshots")

    def detail(path):
        return (api(path+"/appStoreReviewDetail",optional=True) or {}).get("data")
    current=detail(ver)
    check(current,"review information missing")
    fields=attr(current)
    check(all(fields.get(k) for k in ("contactFirstName","contactLastName","contactEmail","contactPhone")),"review contact missing")
    if fields.get("demoAccountRequired"):
        check(fields.get("demoAccountName"),"review setup missing")
    update=REVIEW.read_text(encoding="utf-8").strip()
    original=fields.get("notes") or ""
    if update not in original:
        if not original:
            original=attr(detail(old)).get("notes") or ""
        retained=original.replace("LetsGo2Travel 1.4.2 provides","LetsGo2Travel provides")
        notes=(update+"\n\n"+retained).strip()
        check(len(notes)<=4000,"review notes too long")
        write("appStoreReviewDetails",current["id"],{"notes":notes})
        check((attr(detail(ver)).get("notes") or "").strip()==notes,"review notes readback")
    log("Verified review notes and existing contact")

def submit(vid,bid):
    ver="/appStoreVersions/"+vid
    queries={"filter[platform]":"IOS","filter[state]":"READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES,CANCELING,COMPLETING"}
    drafts=listing(PREFIX+"/reviewSubmissions",**queries)
    check(len(drafts)<=1,"multiple review requests")
    if drafts:
        sub=drafts[0]
        check(attr(sub)["state"]=="READY_FOR_REVIEW","another submission is active")
    else:
        sub=write("reviewSubmissions",attrs={"platform":"IOS"},links={"app":rel("apps",APP)})
    rid=sub["id"]
    path="/reviewSubmissions/"+rid+"/items"

    def items():
        records=listing(path,include="appStoreVersion")
        check(len(records)<=1,"do not submit unrelated items")
        if records:
            target=records[0]["relationships"].get("appStoreVersion",{}).get("data") or {}
            check(target=={"type":"appStoreVersions","id":vid},"other item in review draft")
        return records

    if not items():
        write("reviewSubmissionItems",links={"reviewSubmission":rel("reviewSubmissions",rid),
            "appStoreVersion":rel("appStoreVersions",vid)})
    check(len(items())==1 and buildid(ver)==bid,"verify submission contents")
    check(attr(api(ver)["data"])["releaseType"]=="AFTER_APPROVAL","check release method")
    log("Submitting sole review item",vid,"build",BUILD,"submission",rid)
    result=write("reviewSubmissions",rid,{"submitted":True})
    log("Submission response",attr(result).get("state"))
    for _ in range(6):
        response=attr(api("/reviewSubmissions/"+rid)["data"])
        version=attr(api(ver)["data"])
        log("APPLE",rid,response.get("state"),response.get("submittedDate"),V,BUILD,version["appVersionState"])
        if response["state"] in {"WAITING_FOR_REVIEW","IN_REVIEW","COMPLETE"} and version["appVersionState"] in DONE:
            return
        time.sleep(4)
    raise RuntimeError("verify submission manually before retry")

def run(mode):
    check(mode in ("prepare","submit"),"invalid mode")
    app=attr(api(PREFIX)["data"])
    check(app["bundleId"]==BUNDLE and app["primaryLocale"]=="tr","wrong app or locale")
    versions=api(PREFIX+"/appStoreVersions",params={"filter[platform]":"IOS","limit":50})["data"]
    previous=[r for r in versions if attr(r)["versionString"]=="1.4.2"]
    current=[r for r in versions if attr(r)["versionString"]==V]
    check(len(previous)==1 and len(current)<=1,"verify app history")
    if current and attr(current[0])["appVersionState"] in DONE:
        if mode=="submit":
            check(buildid("/appStoreVersions/"+current[0]["id"])==findbuild(),"different build already submitted")
            log("Verified existing submission",V,BUILD,current[0]["id"],attr(current[0])["appVersionState"])
        else:
            log("Already submitted",V,current[0]["id"],attr(current[0])["appVersionState"])
        return
    check(attr(previous[0])["appVersionState"]=="READY_FOR_DISTRIBUTION","public version changed")
    old="/appStoreVersions/"+previous[0]["id"]
    check(not any(attr(r)["versionString"]!=V and attr(r)["appVersionState"] in
        ("PREPARE_FOR_SUBMISSION","READY_FOR_REVIEW","WAITING_FOR_REVIEW","IN_REVIEW") for r in versions),
        "unrelated version active")
    log("Verified public 1.4.2, target",V,mode)
    if current:
        target=current[0]
    else:
        target=write("appStoreVersions",attrs={"versionString":V,"platform":"IOS","releaseType":"AFTER_APPROVAL"},
            links={"app":rel("apps",APP)})
        time.sleep(5)
    vid=target["id"]
    ver="/appStoreVersions/"+vid
    state=attr(target)["appVersionState"]
    log("Version",vid,V,state,attr(target)["releaseType"])
    check(state in ("PREPARE_FOR_SUBMISSION","READY_FOR_REVIEW"),"draft state needs attention")
    check(attr(target)["releaseType"]=="AFTER_APPROVAL","review release timing")
    linked=buildid(ver)
    if mode=="prepare":
        check(not linked,"a build is already attached")
        prepare(old,ver)
        log("DRAFT READY",V,vid)
        return
    bid=findbuild()
    check(linked is None or linked==bid,"a different build is attached")
    prepare(old,ver)
    if not linked:
        api(ver+"/relationships/build","PATCH",data=rel("builds",bid)["data"])
    check(buildid(ver)==bid,"build association failed")
    log("Verified production build",V,BUILD,bid)
    submit(vid,bid)

if __name__=="__main__":
    try:
        transport=session()
        run(sys.argv[1])
    except Exception as ex:
        log("STOP",stage,type(ex).__name__,str(ex) if type(ex) is RuntimeError and ex.__traceback__ and re.fullmatch(r"[a-zA-Z .0-9]{1,65}",str(ex)) else "")
        sys.exit(1)
