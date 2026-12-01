"""Release only the reviewed web assets and GAS source; never run candidate code here."""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib import error, parse, request

REPO = 'sherryaerial-web/sub.html'
GITHUB = 'https://api.github.com/repos/' + REPO
SITE = 'https://sherryaerial-web.github.io/sub.html/'
PROJECT = os.environ.get('CLASSROOM_GAS_PROJECT', '')
DEPLOYMENT = os.environ.get('CLASSROOM_GAS_DEPLOY', '')
GAS = 'https://script.googleapis.com/v1/projects/' + PROJECT
DEP = '/deployments/' + DEPLOYMENT
STATE = '.github/classroom-release/state.json'
STAGE = Path('stage')
CONTROL = Path('control')
HEX = re.compile('[0-9a-f]{40}')
WEB = re.compile(r'(?:[A-Za-z0-9_-]+\.(?:html|js|css|webmanifest)|assets/[A-Za-z0-9_./-]+\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?))\Z')
SCRIPT = re.compile(r'[a-zA-Z0-9_\-]+\.gs\Z')


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args])


def rev(repo, ref):
    return git(repo, 'rev-parse', '--verify', ref).decode().strip()


def files(repo, commit):
    paths = {}
    for entry in git(repo, 'ls-tree', '-rz', '--full-tree', commit).split(b'\0'):
        if not entry:
            continue
        meta, raw = entry.split(b'\t', 1)
        name = raw.decode()
        if WEB.fullmatch(name) or SCRIPT.fullmatch(name) or name == 'appsscript.json':
            mode, kind, oid = meta.decode().split()
            require(mode in ('100644','100755') and kind=='blob', '不支援的檔案型態 '+name)
            require('..' not in name.split('/'), '無效路徑')
            paths[name] = oid
    return paths


def blob(repo, oid):
    return git(repo, 'cat-file','blob',oid)


def state_at(commit):
    return json.loads(git(CONTROL,'show',commit+':'+STATE))


def plan(head, candidate):
    require(HEX.fullmatch(head) and HEX.fullmatch(candidate), '無效的完整 SHA')
    state = state_at(head)
    base = state['staging']
    require(HEX.fullmatch(base) and type(state['gasVersion']) is int,'發布基準格式異常')
    git(STAGE,'merge-base','--is-ancestor',base,candidate)
    git(STAGE,'merge-base','--is-ancestor',candidate,'origin/main')
    old, new, public = files(STAGE,base), files(STAGE,candidate), files(CONTROL,head)
    for p in set(public) | set(old):
        if WEB.fullmatch(p):
            require(public.get(p)==old.get(p),'正式網頁與上次發布基準不同：'+p)
    changes = sorted(p for p in old.keys() | new.keys() if old.get(p)!=new.get(p))
    web = [p for p in changes if WEB.fullmatch(p)]
    gas = [p for p in changes if p not in web]
    return state,old,new,web,gas


def emit_plan():
    head = rev(CONTROL,'HEAD')
    candidate=os.environ.get('CANDIDATE','').strip()
    mode=os.environ.get('MODE','rehearse') or 'rehearse'
    if os.environ.get('ISSUE_TITLE'):
        match=re.fullmatch(r'classroom-release ([0-9a-f]{40})',os.environ['ISSUE_TITLE'])
        require(match,'發布單標題格式有誤')
        candidate,mode=match[1],'release'
    require(mode in ('rehearse','release'), '無效模式')
    candidate=candidate or rev(STAGE,'origin/main')
    state,old,new,web,gas=plan(head,candidate)
    require(mode=='rehearse' or web or gas,'沒有可發布的程式差異')
    if subprocess.run(['git','-C',str(STAGE),'diff','--check',state['staging'],candidate],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
        raise RuntimeError('請在私人測試庫修正 diff --check 所列問題')
    with open(os.environ['GITHUB_OUTPUT'],'a') as out:
        for key,val in {'candidate':candidate,'head':head,'mode':mode}.items():
            print(key+'='+val,file=out)
    with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as report:
        print('## 教室發布審閱\n',file=report)
        print('模式',mode,'｜候選版本',candidate,'｜原 GAS 版本',state['gasVersion'],file=report)
        print('\n網頁檔案：',', '.join(web) or '無差異',file=report)
        print('\nGAS 檔案：',', '.join(gas) or '無差異',file=report)
        print('\n核准僅適用這個版本。演練只讀取正式服務。',file=report)


class SameOriginRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        origin = lambda url: parse.urlsplit(url)[:2]
        if origin(req.full_url) != origin(newurl):
            raise RuntimeError('已停止帶有憑證的跨站轉址')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def http(url, method='GET', data=None, headers=None):
    req = request.Request(url,method=method,headers=headers or {},data=data)
    opener = request.build_opener(SameOriginRedirect()) if headers or data else request.build_opener()
    with opener.open(req,timeout=40) as res:
        return res.read()


def api(url, token, method='GET', body=None):
    data=json.dumps(body,ensure_ascii=False).encode() if body is not None else None
    headers={'Authorization':'Bearer '+token,'Content-Type':'application/json','User-Agent':'classroom-release'}
    if method == 'GET':
        headers['Cache-Control'] = 'no-cache'
    result=http(url,method,data,headers)
    return json.loads(result) if result else {}


def gas_files(tree):
    result=[]
    for path,oid in sorted(tree.items()):
        if WEB.fullmatch(path):
            continue
        manifest=path=='appsscript.json'
        name='appsscript' if manifest else ('程式碼' if path=='Code.gs' else path[:-3])
        result.append(dict(name=name,type='JSON' if manifest else 'SERVER_JS',source=blob(STAGE,oid).decode()))
    return result


def signatures(items):
    result={}
    for item in items:
        key=(item['name'],item['type'])
        require(key not in result,'重複 GAS 模組')
        data=item['source']
        if key[1]=='JSON':
            data=json.dumps(json.loads(data),sort_keys=True,separators=(',',':'))
        result[key]=hashlib.sha256(data.encode()).hexdigest()
    return result


class Targets:
    def __init__(self):
        require(all(re.fullmatch('[A-Za-z0-9_-]+', value) for value in (PROJECT, DEPLOYMENT)), '缺少教室發布目標')
        auth=json.loads(os.environ.pop('GAS_OAUTH'))
        auth['grant_type']='refresh_token'
        answer=json.loads(http('https://oauth2.googleapis.com/token','POST',parse.urlencode(auth).encode()))
        self.google=answer['access_token']
        self.github=os.environ.pop('GH_TOKEN')
    def gas(self,path,method='GET',body=None):
        try:
            return api(GAS+path,self.google,method,body)
        except error.HTTPError as failure:
            if failure.code != 403:
                raise
            # The workflow log is public. Never include Google's raw response or identifiers.
            detail = failure.read(65536).decode('utf-8', errors='replace').lower()
            if 'access_token_scope_insufficient' in detail or 'insufficient authentication scopes' in detail:
                reason = 'Google 回報發布授權缺少必要範圍'
            elif 'service_disabled' in detail or 'accessnotconfigured' in detail:
                reason = 'Google 回報此應用程式的 API 未啟用'
            elif 'script.google.com/home/usersettings' in detail or 'user has not enabled' in detail:
                reason = 'Google 回報帳號尚未啟用 Apps Script API 存取'
            elif 'caller does not have permission' in detail or 'forbidden for the caller' in detail:
                reason = 'Google 回報呼叫帳號沒有執行此操作的權限'
            else:
                reason = 'Google 未提供可公開辨識的拒絕原因'
            raise RuntimeError('GAS HTTP 403：' + reason) from None
    def github_api(self,path,method='GET',body=None):
        return api(GITHUB+path,self.github,method,body)
    def head(self):
        return self.github_api('/git/ref/heads/main')['object']['sha']
    def version(self):
        return self.gas(DEP)['deploymentConfig']['versionNumber']
    def release_version_matches(self, version, label):
        config = self.gas(DEP)['deploymentConfig']
        snapshot = self.gas('/versions/'+str(version))
        return (config.get('versionNumber') == snapshot.get('versionNumber') == version
                and config.get('description') == snapshot.get('description') == label)
    def contents(self,version=None):
        return self.gas('/content'+('?versionNumber='+str(version) if version else ''))['files']
    def set_version(self,version,description):
        config=self.gas(DEP)['deploymentConfig']
        return self.gas(DEP,'PUT',{'deploymentConfig':{**config,'description':description,'versionNumber':version}})
    def gas_health(self):
        body=http('https://script.google.com/macros/s/'+DEPLOYMENT+'/exec')
        require('系統連線正常' in body.decode(),'GAS 健康回應有誤')
    def set_ref(self,sha):
        self.github_api('/git/refs/heads/main','PATCH',{'sha':sha,'force':False})
    def tree_commit(self,parent,tree,message):
        return self.github_api('/git/commits','POST',{'message':message,'tree':tree,'parents':[parent]})['sha']
    def candidate_commit(self,head,candidate,new,web,version):
        tree=self.github_api('/git/commits/'+head)['tree']['sha']
        records=[]
        for p in web+[STATE]:
            oid=None
            if p==STATE or p in new:
                data=(json.dumps({'staging':candidate,'gasVersion':version},separators=(',',':'))+'\n').encode() if p==STATE else blob(STAGE,new[p])
                oid=self.github_api('/git/blobs','POST',{'encoding':'base64','content':base64.b64encode(data).decode()})['sha']
                if p!=STATE: require(oid==new[p],'網頁內容雜湊不符')
            records.append({'path':p,'mode':'100644','type':'blob','sha':oid})
        newtree=self.github_api('/git/trees','POST',{'base_tree':tree,'tree':records})['sha']
        return self.tree_commit(head,newtree,'發布教室版本 '+candidate[:12]),tree
    def pages(self,web,tree,build=False):
        if build:
            try: self.github_api('/pages/builds','POST',{})
            except error.HTTPError as e:
                if e.code not in (409,429): raise
        for attempt in range(30 if build else 1):
            try:
                for p in web:
                    try: data=http(SITE+parse.quote(p)+'?release='+str(time.time_ns()))
                    except error.HTTPError as e:
                        if p not in tree and e.code==404: continue
                        raise
                    require(p in tree and data==blob(STAGE,tree[p]),'公開檔案內容不符：'+p)
                return
            except (RuntimeError,OSError):
                if attempt+1==(30 if build else 1):raise
                time.sleep(8)


class UnexpectedDeployment(RuntimeError):
    """An unrelated deployment was observed. Recovery must not overwrite it."""


def verify_live(t,version,items,previous=None):
    # A successful update can still be followed by a read of the previous deployment.
    for attempt in range(12):
        seen = t.version()
        if seen == version:
            break
        observed = seen if type(seen) is int else '未知'
        detail = f'GAS 正式版本不符（預期 {version}，第 {attempt + 1} 次讀到 {observed}）'
        if previous is None or seen != previous:
            raise UnexpectedDeployment(detail + '，請核對其他部署')
        require(attempt < 11, detail)
        time.sleep(3)
    require(signatures(t.contents(version))==signatures(items),'GAS 正式模組不符')
    t.gas_health()


def execute(t,head,candidate,mode):
    state,old,new,web,gas=plan(head,candidate)
    oldver=state['gasVersion']
    oldfiles,newfiles=gas_files(old),gas_files(new)
    require(t.head()==head,'核准期間正式 main 已更新，請重建發布單')
    entry_version=t.version()
    resuming=entry_version!=oldver
    label='教室發布 '+candidate[:12]
    if resuming:
        require(mode=='release' and gas and entry_version>oldver
                and t.release_version_matches(entry_version,label),'GAS 正式部署與本次發布不符')
        require(signatures(t.contents(oldver))==signatures(oldfiles),'GAS 原版本模組不符')
    entry_files=newfiles if resuming else oldfiles
    verify_live(t,entry_version,entry_files)
    editor_before=t.contents()
    editor_sig=signatures(editor_before)
    new_sig=signatures(newfiles)
    require(editor_sig==signatures(oldfiles) or (resuming and editor_sig==new_sig),'GAS 編輯器有其他變更')
    t.pages([p for p in old if WEB.fullmatch(p)],old)
    if mode=='rehearse':
        print('演練通過：核准版本、正式 GAS 全部模組、健康回應及公開網頁內容均已核對。')
        return
    require(mode=='release' and (web or gas),'沒有可發布的程式變更')
    version=entry_version
    commit=oldtree=None
    editor_written=deployment_requested=False
    try:
        if gas and editor_sig!=new_sig:
            require(t.head()==head and t.version()==entry_version and signatures(t.contents())==editor_sig,
                    '寫入前正式版本或編輯器已更新')
            editor_written=True
            t.gas('/content','PUT',{'files':newfiles})
            require(signatures(t.contents())==new_sig,'GAS 草稿寫入核對失敗')
        if gas and not resuming:
            version=t.gas('/versions','POST',{'description':label})['versionNumber']
            require(signatures(t.contents(version))==new_sig,'GAS 快照核對失敗')
        commit,oldtree=t.candidate_commit(head,candidate,new,web,version)
        require(t.head()==head and t.version()==entry_version and signatures(t.contents())==new_sig,
                '有其他發布或編輯先完成，已停止')
        if gas and not resuming:
            deployment_requested=True
            t.set_version(version,label)
            verify_live(t,version,newfiles,previous=entry_version)
        t.set_ref(commit)
        require(t.head()==commit,'無法確認正式 main 更新')
        t.pages(web,new,build=bool(web))
        verify_live(t,version,newfiles,previous=entry_version if deployment_requested else None)
        require(signatures(t.contents())==new_sig,'GAS 編輯器與正式版本不符')
        print('正式發布已核對：',commit,'GAS',version)
    except UnexpectedDeployment:
        # A later stale read must not authorize a rollback over another deployment.
        raise
    except Exception:
        # Recover only states produced by this exact run. Re-read after uncertain writes.
        remote=t.head()
        require(remote in {head,commit},'正式 main 已有其他提交；請核對後恢復')
        live=t.version()
        require(live in {entry_version,version},'GAS 已有其他部署；請核對後恢復')
        if editor_written or deployment_requested:
            sig=signatures(t.contents())
            require(sig in (editor_sig,new_sig),'GAS 編輯器已有其他異動')
            if deployment_requested:
                t.set_version(entry_version,'恢復原教室版本')
            if editor_written and sig!=editor_sig:
                t.gas('/content','PUT',{'files':editor_before})
            require(signatures(t.contents())==editor_sig,'GAS 編輯器恢復待核對')
        if commit and remote==commit:
            undo=t.tree_commit(commit,oldtree,'恢復發布前的教室版本')
            t.set_ref(undo)
            require(t.head()==undo,'恢復 main 待核對')
            t.pages(web,old,build=bool(web))
        verify_live(t,entry_version,entry_files,previous=version)
        print('已核對原版本；本次發布未完成。')
        raise


if __name__=='__main__':
    if sys.argv[1]=='plan':emit_plan()
    elif sys.argv[1]=='apply':
        execute(Targets(),os.environ['REVIEWED_HEAD'],os.environ['CANDIDATE'],os.environ['MODE'])
    else: raise SystemExit('invalid command')
