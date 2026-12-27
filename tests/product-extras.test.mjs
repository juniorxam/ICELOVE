import {test} from 'node:test';
import assert from 'node:assert/strict';
import {progressFor,suggestProducts,offerText,infoText} from '../src/product-extras-helpers.js';

test('progress uses actual delivery and pickup statuses only',()=>{
 assert.deepEqual(progressFor({status:'Saiu para entrega',payment_state:'paid'}).index,2);
 assert.equal(progressFor({fulfillment:'pickup',status:'Pronto para retirada',payment_state:'paid'}).index,2);
 assert.equal(progressFor({fulfillment:'pickup',status:'Saiu para entrega',payment_state:'paid'}).kind,'unknown');
 assert.equal(progressFor({status:'Entregue',payment_state:'pending'}).kind,'pending');
 assert.equal(progressFor({status:'Cancelado',payment_state:'paid'}).kind,'cancelled');
 assert.equal(progressFor({status:'Desconhecido',payment_state:'paid'}).kind,'unknown');
});
test('suggestions exclude unavailable, already selected, stock limited and combo items',()=>{
 const products=[{id:1,price:10},{id:2,price:10,available:false},{id:3,price:10,category:'Combos'},{id:4,price:10},{id:5,price:10},{id:6,price:10},{id:7,price:'invalid'},{id:8,price:10}];
 assert.deepEqual(suggestProducts(products,{1:1},p=>p.id===4,id=>id===5?0:50).map(p=>p.id),[6,8]);
});
test('promotions are based on actual offer details',()=>{
 assert.equal(offerText({type:'PERCENT',value:10}),'10% de desconto');
 assert.equal(offerText({type:'FREIGHT',value:0}),'Frete grátis');
 assert.equal(offerText({type:'GIFT',gift:'Brinde'}),'Brinde: Brinde');
 assert.equal(offerText({type:'PERCENT',value:200}),'Consulte as condições da promoção');
 assert.equal(infoText(null),'');
 assert.equal(infoText([' Leite ','',false,'Cacau']),'Leite, Cacau');
});
