// Unsigned, disputed and test acts are filtered in SQL. Enforce the package contract again in the browser.
(function(w){
'use strict';
const textEncoder=new TextEncoder()
const esc=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const fields=[
 ['branch','Филиал',19],['name','Контрагент',36],['tax','УНП',16],['start','Начало',14],['end','Окончание',14],['manager','МПП',22],['employee','Провёл лично',22],
 ['channel','Связь',17],['contact','Контакт',14],['signed','Подписан',14],['received','Получен',14],
 ['expected','1С, BYN',17],['actual','Клиент, BYN',17],['difference','Разница, BYN',18],['path','Вложение',55],['sha','SHA-256',68]
]
function normalize(r,month){
 const ids=new Set(),files=new Set(),keys=new Set()
 const rows=r.rows.map(x=>{
  const key=[x.branch,x.tax,x.start,x.end].join('/')
  if(x.difference!==0||!Number.isSafeInteger(x.expected)||x.expected!==x.actual||!x.employee||!x.signed||!x.received?.startsWith(month.slice(0,7))||
     !/^\d{9}$/.test(x.tax)||!/^\d{4}-\d\d-\d\d$/.test(x.end)||!/^\d{4}-\d\d-\d\d$/.test(x.start)||x.start>x.end||x.signed>x.received||
     !/^[a-f0-9]{64}$/.test(x.sha)||!/^[a-f0-9-]{36}$/.test(x.id)||!['png','jpg','pdf'].includes(x.type)||x.test||
     ids.has(x.id)||files.has(x.sha)||keys.has(key))throw Error('ACT_REGISTRY_INVALID')
  files.add(x.sha);keys.add(key);ids.add(x.id)
  return {...x,expected:x.expected/100,actual:x.actual/100,difference:0,path:'acts/'+x.tax+'_'+x.start+'_'+x.end+'_'+x.id+'.'+x.type}
 })
 return {closed:r.closed,rows}
}
function workbook(report,month,archive){
 const n=fields.length, last=String.fromCharCode(64+n), final=report.rows.length+4
 const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
 const attrs='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
 const rels='http://schemas.openxmlformats.org/package/2006/relationships'
 const types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
 const parts=[]
 const part=(name,body)=>parts.push([name,textEncoder.encode(xml+body)])
 part('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+['workbook','worksheets/sheet1','styles'].map((f,i)=>'<Override PartName="/xl/'+f+'.xml" ContentType="'+types+['sheet.main','worksheet','styles'][i]+'+xml"/>').join('')+'</Types>')
 const rel=(name,items)=>part(name,'<Relationships xmlns="'+rels+'">'+items.map(([t,d],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+attrs+'/'+t+'" Target="'+d+'"/>').join('')+'</Relationships>')
 rel('_rels/.rels',[['officeDocument','xl/workbook.xml']])
 rel('xl/_rels/workbook.xml.rels',[['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']])
 part('xl/workbook.xml','<workbook xmlns="'+main+'" xmlns:r="'+attrs+'"><sheets><sheet name="Реестр" sheetId="1" r:id="rId1"/></sheets></workbook>')
 const styles=['<font><sz val="11"/><name val="Calibri"/></font>','<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>']
 const fills=['<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>','<fill><patternFill patternType="solid"><fgColor rgb="FF185FA5"/><bgColor indexed="64"/></patternFill></fill>']
 const xf=(i,j,k)=>'<xf numFmtId="'+k+'" fontId="'+i+'" fillId="'+j+'" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1"/>'
 part('xl/styles.xml','<styleSheet xmlns="'+main+'"><fonts count="2">'+styles.join('')+'</fonts><fills count="3">'+fills.join('')+'</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3">'+xf(0,0,0)+xf(1,2,0)+xf(0,0,4)+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
 const cell=(value,style=0)=>typeof value==='number'?'<c s="2"><v>'+value.toFixed(2)+'</v></c>':'<c t="inlineStr" s="'+style+'"><is><t>'+esc(value)+'</t></is></c>'
 const row=(no,cells,height=19)=>'<row r="'+no+'" ht="'+height+'" customHeight="1">'+cells.join('')+'</row>'
 const title='Акты сверки · '+month.slice(0,7)+' · '+(report.closed?'Закрытый месяц':'Предварительный')+' · '+report.rows.length
 const sheet='<worksheet xmlns="'+main+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+fields.map(([,,width],i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1"/>').join('')+'</cols><sheetData>'+
 row(1,[cell(title,1)],29)+row(2,[cell('Рабочий формат для ЦО. Клиент должен нам — плюс, мы клиенту — минус. Суммы в BYN.')])+row(4,fields.map(([,label])=>cell(label,1)),25)+report.rows.map((x,i)=>row(5+i,fields.map(([key])=>cell(x[key])))).join('')+
 '</sheetData><autoFilter ref="A4:'+last+final+'"/><mergeCells count="2"><mergeCell ref="A1:'+last+'1"/><mergeCell ref="A2:'+last+'2"/></mergeCells><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>'
 part('xl/worksheets/sheet1.xml',sheet)
 return archive(parts)
}
async function preview(target,month,rpc,button){
 const pack=normalize(await rpc('registry',{month}),month)
 if(!target.isConnected)return
 const staff=new Set(pack.rows.map(x=>x.employee))
 const partners=new Set(pack.rows.map(x=>x.tax))
 target.innerHTML='<div class="va-line"><h3>Реестр для ЦО · '+month.slice(0,7)+'</h3><span class="va-pill">'+(pack.closed?'Закрытый месяц':'Предварительный')+'</span></div>'+
 '<div class="va-stats">'+[['Актов',pack.rows.length],['Контрагентов',partners.size],['Провели лично',staff.size],['С расхождением в реестре',0]].map(([label,v])=>'<div class="va-box">'+label+'<strong>'+v+'</strong></div>').join('')+'</div>'+
 '<p>По дате получения. Включены только подписанные акты без расхождений.</p>'+
 (pack.rows.length?'<div class="va-line">'+button('excel','Скачать Excel','','primary')+button('registry','ZIP со сканами')+'</div>':'<p>Актов для передачи пока нет.</p>')+
 '<section id="vt-pack" role="status"></section>'+
 '<div class="va-grid"><table><thead><tr>'+['Контрагент','УНП','Завершил','Подписан','Получен','Сальдо, BYN'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+
 pack.rows.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.tax)+'</td><td>'+esc(x.employee)+'</td><td>'+esc(x.signed)+'</td><td>'+esc(x.received)+'</td><td>'+x.expected.toFixed(2).replace('.',',')+'</td></tr>').join('')+'</tbody></table></div>'
}
w.ActRegistry={workbook,normalize,preview,fields}
})(window);
