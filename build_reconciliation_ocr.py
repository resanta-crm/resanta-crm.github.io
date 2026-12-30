from pathlib import Path
import urllib.request, tarfile, hashlib, io
dest=Path('_site/assets/recon-local')
dest.mkdir(parents=True,exist_ok=True)
packages={
 '@e965/xlsx@0.20.3':['dist/xlsx.full.min.js'],
 'tesseract.js@6.0.1':['dist/tesseract.min.js','dist/worker.min.js','dist/tesseract.min.js.LICENSE.txt','dist/worker.min.js.LICENSE.txt'],
 'tesseract.js-core@6.1.2':['tesseract-core-lstm.wasm.js','tesseract-core-simd-lstm.wasm.js'],
 '@tesseract.js-data/rus@1.0.0':['4.0.0/rus.traineddata.gz'],
 'pdfjs-dist@5.4.624':['build/pdf.mjs','build/pdf.worker.mjs'],
}
hashes={
 '@e965/xlsx@0.20.3':'f93cd23533d5356f34d4b24ea48431f8cf8945d1ae1bd2045ab5d92163c82bb2',
 'tesseract.js@6.0.1':'4a208f2560a527ea9fc339ba2fdf125c13bca6638c194a149379601a1418d0ed',
 'tesseract.js-core@6.1.2':'1b5863e7d912de9fc639222a38ede7876b2344565f8ad8d9527b242b0d793e24',
 '@tesseract.js-data/rus@1.0.0':'57b66bc5becf6ecfeb337c4eecf3d9770e17e3ea9f2c9c28e308c5cd04ce1be2',
 'pdfjs-dist@5.4.624':'5c387457cd03cc2e7b9c9b1ed642e8148d1ba44c3b8e5b5b771526feb24b61b9',
}
def install(package):
    name,ver=package.rsplit('@',1)
    url='https://registry.npmjs.org/'+name+'/-/'+name.split('/')[-1]+'-'+ver+'.tgz'
    with urllib.request.urlopen(url,timeout=45) as resp:
        raw=resp.read(85000000)
    digest=hashlib.sha256(raw).hexdigest()
    if digest!=hashes[package]:
        raise RuntimeError('Invalid package digest: '+package)
    with tarfile.open(fileobj=io.BytesIO(raw),mode='r:gz') as src:
        for path in [*packages[package], 'LICENSE.md' if name=='tesseract.js' else 'LICENSE']:
            if 'rus' in package and path=='LICENSE':
                (dest/'rus.LICENSE').write_bytes((dest/'pdfjs-dist.LICENSE').read_bytes())
                continue
            m=src.getmember('package/'+path)
            assert m.isfile() and m.size<18000000
            fname=name.split('/')[-1]+'.LICENSE' if path.startswith('LICENSE') else path.split('/')[-1]
            (dest/fname).write_bytes(src.extractfile(m).read())
for p in ('pdfjs-dist@5.4.624', 'tesseract.js@6.0.1','tesseract.js-core@6.1.2','@tesseract.js-data/rus@1.0.0'):
    install(p)

install('@e965/xlsx@0.20.3')
