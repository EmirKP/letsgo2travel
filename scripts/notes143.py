"""Update only the Turkish What's New text of the iOS 1.4.3 release. No API data in artifacts."""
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

def attr(record):
    return record["attributes"]

def buildid(ver):
    r=api(ver+"/relationships/build",optional=True)
    return ((r or {}).get("data") or {}).get("id")


from hashlib import sha256
VID="810b1565-718c-46c9-989e-951444ff05b7"
BID="6bf97dff-2e8e-47b5-a26f-94d135c087c3"
SID="f9a1211f-3e53-4848-875a-9ce5fb0c62d9"
VERSION="/appStoreVersions/"+VID
PREVIOUS="e48830d587e10d7bc8556b68361fe09cdc9c9515190f4ed707813b3b3c300a8d"
UPDATED="c707c3fa72639a4d14eb6addd32bd485ce6c7a73863514da48efa944af472b04"

def digest(value):
    return sha256(value.encode("utf-8")).hexdigest()

def verify_target():
    versions=listing(PREFIX+"/appStoreVersions",**{"filter[platform]":"IOS","filter[versionString]":V})
    check(len(versions)==1 and versions[0]["id"]==VID,"version changed")
    status=attr(versions[0])
    check(status["platform"]=="IOS" and status["versionString"]==V,"wrong version")
    check(buildid(VERSION)==BID,"wrong build")
    submission=attr(api("/reviewSubmissions/"+SID)["data"])
    log("Status",V,BUILD,status["appVersionState"],submission["state"],status["releaseType"])
    return status["appVersionState"]

def read_notes():
    records=listing(VERSION+"/appStoreVersionLocalizations",**{"filter[locale]":"tr"})
    check(len(records)==1 and attr(records[0])["locale"]=="tr","wrong locale")
    return records[0]["id"],attr(records[0])["whatsNew"]

def update():
    notes=json.loads(Path("store/apple/metadata/tr-TR.json").read_text(encoding="utf-8"))["whatsNew"]
    check(digest(notes)==UPDATED and len(notes)<=4000 and notes.count("•")==8,"wrong note input")
    state=verify_target()
    ident,old=read_notes()
    log("Current TR",len(old),digest(old))
    if old!=notes:
        check(digest(old)==PREVIOUS,"notes changed since submission")
        check(state in ("WAITING_FOR_REVIEW","IN_REVIEW","READY_FOR_REVIEW","PREPARE_FOR_SUBMISSION","METADATA_REJECTED","REJECTED"),"version locked")
        result=api("/appStoreVersionLocalizations/"+ident,"PATCH",data={
            "type":"appStoreVersionLocalizations","id":ident,"attributes":{"whatsNew":notes}})
        log("Patch response",attr(result["data"])["whatsNew"]==notes)
    for _ in range(4):
        loc,now=read_notes()
        if loc==ident and now==notes:
            log("VERIFIED TR",len(now),digest(now))
            verify_target()
            return
        time.sleep(3)
    raise RuntimeError("check Apple readback")

if __name__=="__main__":
    try:
        transport=session()
        update()
    except Exception as ex:
        log("STOP",stage,type(ex).__name__,str(ex) if type(ex) is RuntimeError and len(str(ex))<70 else "")
        sys.exit(1)
