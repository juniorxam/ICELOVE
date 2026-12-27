import test from 'node:test';
import assert from 'node:assert/strict';
import {orderStage,stageCounts,newlyPaid} from '../src/orderPipeline.js';
const orders=[
{id:'a',status:'Pedido recebido',payment_state:'paid'},
{id:'b',status:'Pedido recebido',payment_state:'pending'},
{id:'c',status:'Em preparação',payment_state:'paid'},
{id:'d',status:'Pronto para retirada',payment_state:'paid'},
{id:'e',status:'Saiu para entrega',payment_state:'paid'},
{id:'f',status:'Entregue',payment_state:'paid'},
{id:'g',status:'Cancelado',payment_state:'paid'},
{id:'h',status:'Desconhecido',payment_state:'paid'}
];
test('maps actual statuses without promoting unpaid orders',()=>{
 assert.deepEqual(orders.map(orderStage),['received','pending','preparing','ready','ready','done','cancelled','other']);
 assert.equal(stageCounts(orders).ready,2);
});
test('alerts only unseen newly paid orders in received state',()=>{
 assert.deepEqual(newlyPaid(orders,new Set()),['a']);
 assert.deepEqual(newlyPaid(orders,new Set(['a'])),[]);
 assert.deepEqual(newlyPaid([{...orders[1],payment_state:'paid'}],new Set(['a'])),['b']);
});
