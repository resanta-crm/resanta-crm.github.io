import re,zipfile,xml.etree.ElementTree as ET
from pathlib import Path
def sheet(path):
    with zipfile.ZipFile(path) as z:
        if sum(f.file_size for f in z.infolist())>64000000:raise ValueError('file size')
        strings=[''.join(v.itertext()) for v in ET.fromstring(z.read('xl/sharedStrings.xml'))]
        for r in ET.fromstring(z.read('xl/worksheets/sheet1.xml')).iterfind('.//{*}row'):
            row={}
            for c in r.findall('{*}c'):
                val=c.findtext('{*}v')
                if val:
                    k=re.sub('[0-9]','',c.get('r'))
                    row[k]=(strings[int(val)] if c.get('t')=='s' else val).strip()
            yield row
