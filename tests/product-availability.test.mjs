import test from 'node:test';
import assert from 'node:assert/strict';
import {orderExpired,isGeladinhoComboItem} from '../src/productAvailability.js';
test('seasonal cutoff is inclusive in Palmas timezone',()=>{
 const p={order_until:'2026-12-29'};
 assert.equal(orderExpired(p,new Date('2026-12-30T02:59:59Z')),false);
 assert.equal(orderExpired(p,new Date('2026-12-30T03:00:00Z')),true);
 assert.equal(orderExpired({},new Date('2026-12-30T03:00:00Z')),false);
});
test('dessert and family combo are excluded from four-geladinho combo',()=>{
 assert.equal(isGeladinhoComboItem({category:'Sobremesas'}),false);
 assert.equal(isGeladinhoComboItem({category:'Combos'}),false);
 assert.equal(isGeladinhoComboItem({category:'Especiais'}),true);
});
