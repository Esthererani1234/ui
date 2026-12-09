import {officeAddress} from '../../shared/business.js';
import {PDFDocument,rgb} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {readFile} from 'node:fs/promises';
import {money,timeLabel,deliveryRecipient,acknowledgment,serialAcknowledgment,unitText} from '../../shared/deliveryDocs.js';
const titles={invoice:'Customer invoice',packing:'Packing slip',ack:'Delivery acknowledgment',signed:'Delivery acknowledgment'};
const assets=()=>Promise.all(['fonts/DejaVuSans.ttf','fonts/DejaVuSans-Bold.ttf','document-logo.png'].map(n=>readFile(new URL('../assets/'+n,import.meta.url))));
export async function renderDeliveryPdf({order:o,items,delivery:d},kind,id,issued,receipt,paper='letter'){
 const thermal=paper==='thermal',left=thermal?13:40,right=thermal?275:572;
 const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);
 const [a,b,c]=await assets(),font=await pdf.embedFont(a,{subset:true}),bold=await pdf.embedFont(b,{subset:true}),logo=await pdf.embedPng(c);
 const ink=rgb(.07,.12,.17),muted=rgb(.31,.36,.4),gold=rgb(.62,.45,.16);
 let p,y;const black=rgb(0,0,0);pdf.setTitle(titles[kind]+' · '+o.order_number);pdf.setAuthor('Gold On The Spot');
 function put(s,x,yy,size=10,f=font,color=ink){p.drawText(String(s).replace(/[\x00-\x1f]/g,' '),{x,y:yy,font:f,size,color:thermal?black:color})}
 function line(x1,x2,yy,color=gold){p.drawLine({start:{x:x1,y:yy},end:{x:x2,y:yy},thickness:.65,color:thermal?black:color})}
 function page(){if(thermal){
   p=pdf.addPage([288,432]);put('GOLD ON THE SPOT',left,407,13,bold);
   put(titles[kind].toUpperCase(),left,391,11,bold);put('Order '+o.order_number,left,376,9,bold);
   put(timeLabel(issued),left,364,8);line(left,right,357);y=344;
   if(pdf.getPageCount()===1){para(officeAddress.join(' · '),{size:8});if(kind==='invoice')para('Invoice INV-'+id,{size:8})}return;
 }p=pdf.addPage([612,792]);p.drawImage(logo,{x:40,y:712,width:44,height:44});put('Gold On The Spot',96,737,19,bold);put('goldonthespot.com   ·   support@goldonthespot.com',97,718,9,font,muted);put(officeAddress.join(' · '),97,703,8,font,muted);line(40,572,692);y=666;put(titles[kind],40,y,20,bold);y-=20;put('Order '+o.order_number+'   ·   '+timeLabel(issued),40,y,9);y-=19;if(kind==='invoice'){put('Invoice INV-'+id,40,y,8,font,muted);y-=17}}
 function need(h){if(y-h<(thermal?23:54))page()}
 function para(s,{x=left,width=right-x,size=thermal?9:10,f=font,color=ink}={}){if(!s)return;const rows=[];let buf='';for(const word of String(s).replace(/\s+/g,' ').trim().split(' ')){if(buf&&f.widthOfTextAtSize(buf+' '+word,size)>width){rows.push(buf);buf=''}for(const ch of (buf?' ':'')+word){if(buf&&f.widthOfTextAtSize(buf+ch,size)>width){rows.push(buf);buf=''}buf+=ch}}if(buf)rows.push(buf);for(const r of rows){const step=size+(thermal?2:4);need(step);put(r,x,y,size,f,color);y-=step}}
 function checks(labels){if(thermal){
   need(labels.length*13);for(const label of labels){p.drawRectangle({x:left,y:y-1,width:8,height:8,borderColor:black,borderWidth:.8});put(label,left+13,y,9);y-=13}return;
 }need(30);let x=40;for(const label of labels){p.drawRectangle({x,y:y-1,width:9,height:9,borderColor:ink,borderWidth:.8});put(label,x+14,y,9);x+=14+font.widthOfTextAtSize(label,9)+19}y-=23}
 function section(s){need(32);y-=5;para(s.toUpperCase(),{size:9,f:bold,color:gold})}
 function addr(ad){if(!ad)return;const a=ad.address||ad;para([a.address_line_1||a.line1,a.address_line_2||a.line2,[a.city,a.state,a.postal_code||a.zip].filter(Boolean).join(', '),a.country].filter(Boolean).join(' · '),{size:9})}
 const deliveryForm=kind==='ack'||kind==='signed';
 page();
 if(deliveryForm){
   section(receipt?'Received by':'Recipient');
   const name=receipt?.name || deliveryRecipient(o,d);
   if(name)para(name,{f:bold});
   if(!receipt){
     if(!name)y-=12;
     line(left,thermal?right:415,y,muted);y-=13;
     para(name?'If someone else receives this order, correct the name above before signing.':'Enter the name of the person receiving this order.',{size:8,color:muted});
   }
   addr(o.shipping_address);
 }else{
   section(kind==='invoice'?'Customer / ship to':'Deliver to');
   const customerName=[o.first_name,o.last_name].filter(Boolean).join(' ');
   para(customerName||o.shipping_address?.name,{f:bold});
   if(o.shipping_address?.name&&o.shipping_address.name!==customerName)para(o.shipping_address.name);
   addr(o.shipping_address);
   if(kind==='invoice'&&o.billing_address){section('Billing address');addr(o.billing_address)}
 }
 const financial=kind==='invoice';
 section('Merchandise');function table(){need(35);line(40,572,y);y-=14;put('DESCRIPTION',40,y,8,bold,muted);put('QTY',financial?360:528,y,8,bold,muted);if(financial){put('UNIT PRICE',404,y,8,bold,muted);put('AMOUNT',506,y,8,bold,muted)}y-=17}
 if(!thermal)table();
 for(const i of items){if(thermal){
   need(29);para(i.quantity+' × '+i.product_name,{f:bold});para(i.description,{size:8});
   para([i.sku,i.metal,i.metal_weight_oz&&i.metal_weight_oz+' troy oz',i.purity].filter(Boolean).join(' · '),{size:8});
   for(const u of i.units||[])para(unitText(u),{size:8});
   if(financial)para(money(i.unit_price)+' each   ·   '+money(i.line_total)+' line total',{size:9,f:bold});
   need(8);line(left,right,y);y-=8;continue
 }if(y<99){page();table()}const top=y;
 put(i.quantity,financial?360:528,top,9,bold);if(financial){put(money(i.unit_price),404,top,9);put(money(i.line_total),572-bold.widthOfTextAtSize(money(i.line_total),9),top,9,bold)}
 para(i.product_name,{width:financial?308:467,f:bold});
 para(i.description,{size:9,color:muted});para([i.sku,i.metal,i.metal_weight_oz&&i.metal_weight_oz+' troy oz',i.purity].filter(Boolean).join(' · '),{size:8,color:muted});
 for(const u of i.units||[])para(unitText(u),{x:48,width:513,size:9});
 y-=4;line(40,572,y,rgb(.83,.84,.85));y-=13}
 if(financial){const selected=o.dual && o.payment_method==='wire' ? [['regular_display','Regular merchandise'],['wire_savings','Wire transfer discount']] : [['subtotal','Subtotal'],['discount_amount','Discount']];
 if(o.dual && o.payment_method==='wire'){o={...o,regular_display:o.dual.regular_subtotal,wire_savings:-Number(o.dual.wire_discount)};}
 for(const [k,n] of [...selected,['tax_amount','Sales tax'],['shipping_amount','Shipping'],['insurance_amount','Insurance'],['payment_surcharge','Payment fee'],['total','Grand total']]){if(o[k]==null||(!Number(o[k])&&!['subtotal','total'].includes(k)))continue;need(20);if(k==='total'&&!thermal){y-=3;p.drawRectangle({x:320,y:y-5,width:252,height:22,color:rgb(.96,.94,.88)})}put(n,thermal?left:328,y,10,k==='total'?bold:font);const amt=money(k==='discount_amount'?-Number(o[k]):k==='subtotal'?Number(o[k])+Number(o.discount_amount||0):o[k]);put(amt,(thermal?right:564)-bold.widthOfTextAtSize(amt,10),y,10,bold);y-=thermal?13:17}
 para([o.payment_method&&'Payment method: '+o.payment_method.toUpperCase(),o.payment_status&&'Payment status: '+o.payment_status.toUpperCase().replaceAll('_',' ')].filter(Boolean).join('    ·    '),{size:9,f:bold});}
 else if(kind==='packing'){section('Packing verification');checks(['Quantity verified','Items checked','Package sealed']);if(thermal){need(63);for(const label of ['Packed by','Date']){y-=16;line(left,right,y);y-=10;para(label,{size:8})}}else{y-=15;para('Packed by: ______________________      Date: ______________________')}}
 else{section('Handoff');para(['Order value: '+money(o.total),d.method,d.actual&&timeLabel(d.actual)].filter(Boolean).join('   ·   '));para(acknowledgment,{size:9});if(items.some(i=>i.units?.some(u=>u.serial)))para(serialAcknowledgment,{size:9});
 if(d.representative)para('Delivered by: '+d.representative,{size:9});
 if(d.notes)para('Delivery notes: '+d.notes,{size:9});
 if(receipt){
   para('ID checked: '+(receipt.idChecked?'Yes':'No')+'   ·   Package: '+receipt.condition,{size:9});
   need(95);y-=5;
   for(const stroke of receipt.strokes)for(let n=1;n<stroke.length;n++){
     const point=([x,z])=>({x:thermal?left+x*(right-left):44+x*290,y:y-z*53});
     p.drawLine({start:point(stroke[n-1]),end:point(stroke[n]),thickness:1.4,color:ink});
   }
   y-=60;line(left,thermal?right:348,y);y-=14;
   para('Recipient signature   ·   Signed '+timeLabel(issued),{size:9,color:muted});
 }else if(thermal){
   need(77);
   for(const label of ['Handed directly to recipient','ID verified','Package condition confirmed']){
     p.drawRectangle({x:left,y:y-1,width:7,height:7,borderColor:black,borderWidth:.8});
     put(label,left+12,y,8);y-=11;
   }
   y-=16;line(left,right,y);y-=10;para('Recipient signature',{size:8});
   if(!d.actual){need(25);y-=13;line(left,right,y);y-=10;para('Delivery date and time',{size:8})}
 }else{
   need(114);y-=6;
   checks(['Handed directly to recipient','ID verified','Package condition confirmed']);
   y-=30;line(40,355,y,ink);if(!d.actual)line(380,572,y,ink);
   y-=13;put('Recipient signature',40,y,9,bold);if(!d.actual)put('Delivery date and time',380,y,9);
   if(!d.notes){y-=28;put('Notes (optional)',40,y,9,font,muted);line(125,572,y,muted)}
 }}
 pdf.getPages().forEach((pg,n)=>{p=pg;if(thermal){put(o.order_number,left,10,8);put((n+1)+' / '+pdf.getPageCount(),right-36,10,8);return}line(40,572,42);put('GOLD ON THE SPOT   /   '+o.order_number,40,27,8,font,muted);put((n+1)+' / '+pdf.getPageCount(),535,27,8,font,muted)});
 return Buffer.from(await pdf.save());
}
