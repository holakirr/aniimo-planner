import {demand,generation} from './power-data.js';

export const generator='1040002', pole='1040001';
export const powerWidth={[generator]:11,[pole]:7};
export function powerCovers(node,item,size) {
  const [w,h]=size(item), width=powerWidth[node.buildingId];
  return Math.abs(node.x-item.x)<(width+w)/2 && Math.abs(node.z-item.z)<(width+h)/2;
}
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const sum=(items,value)=>items.reduce((total,item)=>total+value(item),0);

export function calculatePower({items,rv},size) {
  const covers=(node,item)=>powerCovers(node,item,size);
  const sources=items.filter(item=>item.buildingId===generator);
  const relays=items.filter(item=>item.buildingId===pole);
  const networks=[];
  const byNode=new Map(), byConsumer=new Map();
  // Each generator has its own budget, even when two networks cover the same pole.
  for(const source of sources) {
    const nodes=new Set([source]);
    for(const node of nodes) {
      for(const relay of relays) if(covers(node,relay)) nodes.add(relay);
    }
    networks.push({source,nodes,number:networks.length+1,capacity:generation[source.level]??0});
  }
  for(const network of networks) {
    network.load=0;
    for(const node of network.nodes) byNode.set(node,network);
  }
  const consumers=items.filter(item=>demand(item,rv)).map(item=>{
    const options=networks.flatMap(network=>{
      const node=[...network.nodes].filter(node=>covers(node,item)).sort((a,b)=>distance(a,item)-distance(b,item))[0];
      return node?[{network,node}]:[];
    }).sort((a,b)=>distance(a.node,item)-distance(b.node,item));
    const preferred=item.snapshotGroup && options.findIndex(({network})=>network.source.snapshotGroup===item.snapshotGroup);
    if(preferred>0) options.unshift(...options.splice(preferred,1));
    return {item,cost:demand(item,rv),options};
  }).sort((a,b)=>a.options.length-b.options.length || b.cost-a.cost);
  for(const {item,cost,options} of consumers) {
    const best=options.find(({network})=>network.load+cost<=network.capacity) ||
      options.reduce((best,next)=>!best || next.network.capacity-next.network.load>best.network.capacity-best.network.load?next:best,null);
    if(best) best.network.load+=cost;
    byConsumer.set(item,{cost,...best});
  }
  const uncovered=consumers.filter(({item})=>!byConsumer.get(item).network);
  return {networks,byNode,byConsumer,uncovered,
    demand:sum(consumers,row=>row.cost),uncoveredLoad:sum(uncovered,row=>row.cost),
    shortage:sum(networks,n=>Math.max(0,n.load-n.capacity))};
}

export function proposePower(plan,buildings,size,positionIssue) {
  const covers=(node,item)=>powerCovers(node,item,size);
  const items=plan.items.slice(), before=calculatePower(plan,size), added=[], upgrades=[];
  const limit=id=>buildings.get(id).limits[plan.rv-1];
  const count=id=>items.filter(item=>item.buildingId===id).length;
  const recalculate=()=>calculatePower({...plan,items},size);
  const make=(buildingId,x,z,level=1)=>({instanceId:'power-preview-'+added.length,buildingId,level,x,z,rotation:0,recipeId:''});
  const append=item=>{items.push(item);added.push(item);};
  let result=before;

  function findGenerator(targets) {
    const row=buildings.get(generator).levels[0];
    if(plan.rv<row.rv || count(generator)>=limit(generator)) return;
    let best, bestScore=0,bestDistance=Infinity;
    for(const {item:target} of targets) {
      const [w,h]=size(target), rx=(powerWidth[generator]+w)/2, rz=(powerWidth[generator]+h)/2;
      for(const step of [1,.25]) {
        for(let dz=-rz;dz<=rz;dz+=step) for(let dx=-rx;dx<=rx;dx+=step) {
          const item=make(generator,Math.round((target.x+dx)*4)/4,Math.round((target.z+dz)*4)/4);
          if(!covers(item,target))continue;
          const score=sum(targets,row=>covers(item,row.item)?row.cost:0);
          const shift=distance(item,target);
          if(score<bestScore || (score===bestScore && shift>=bestDistance) || positionIssue(item,items)) continue;
          best=item;bestScore=score;bestDistance=shift;
        }
        if(bestScore) break;
      }
    }
    return best;
  }

  function findPoles(targets) {
    const available=limit(pole)-count(pole);
    if(available<=0 || !result.byNode.size) return [];
    const halfPole=size(make(pole,0,0))[0]/2;
    for(const step of [1,.25]) {
      const seen=new Set(), parents=new Map();
      let frontier=[...result.byNode.keys()];
      for(let depth=1;depth<=available && frontier.length;depth++) {
        const next=[];
        let best, bestScore=0;
        for(const node of frontier) {
          const radius=powerWidth[node.buildingId]/2+halfPole;
          for(let z=Math.ceil(Math.max(-30+halfPole,node.z-radius)/step)*step;z<=Math.min(30-halfPole,node.z+radius);z+=step) {
            for(let x=Math.ceil(Math.max(-40+halfPole,node.x-radius)/step)*step;x<=Math.min(40-halfPole,node.x+radius);x+=step) {
              const key=x+','+z;
              if(seen.has(key) || Math.abs(node.x-x)>=radius || Math.abs(node.z-z)>=radius) continue;
              const trial=make(pole,x,z);
              let overlap=false;
              for(let ancestor=node;parents.has(ancestor);ancestor=parents.get(ancestor)) {
                if(Math.abs(ancestor.x-x)<2*halfPole && Math.abs(ancestor.z-z)<2*halfPole){overlap=true;break;}
              }
              if(overlap) continue;
              seen.add(key);
              if(positionIssue(trial,items)) continue;
              parents.set(trial,node);
              next.push(trial);
              const score=sum(targets,row=>covers(trial,row.item)?row.cost:0);
              if(score>bestScore){best=trial;bestScore=score;}
            }
          }
        }
        if(best) {
          const route=[];
          for(let node=best;parents.has(node);node=parents.get(node)) route.unshift(node);
          return route;
        }
        frontier=next;
      }
    }
    return [];
  }
  if(plan.rv<12 || !before.demand) return {before,result,added,upgrades};
  while(result.uncovered.length) {
    const route=findPoles(result.uncovered);
    if(route.length) {
      for(const item of route) append({...item,instanceId:'power-preview-'+added.length});
    } else {
      const item=findGenerator(result.uncovered);
      if(!item) break;
      append(item);
    }
    result=recalculate();
  }

  while(result.shortage) {
    const network=result.networks.find(n=>n.load>n.capacity && [...n.nodes].some(node=>
      node.buildingId===generator && buildings.get(generator).levels.some(l=>l.level>node.level && l.rv<=plan.rv)));
    if(network) {
      const item=[...network.nodes].find(node=>node.buildingId===generator &&
        buildings.get(generator).levels.some(l=>l.level>node.level && l.rv<=plan.rv));
      const level=buildings.get(generator).levels.find(l=>l.level>item.level && l.rv<=plan.rv).level;
      const next={...item,level};
      if(positionIssue(next,items)) break;
      items[items.indexOf(item)]=next;
      const index=added.indexOf(item);
      if(index>=0) added[index]=next;
      else {
        const upgrade=upgrades.find(u=>u.item.instanceId===item.instanceId);
        if(upgrade) upgrade.item=next;
        else upgrades.push({from:item.level,item:next});
      }
    } else {
      const targets=[...result.byConsumer].flatMap(([item,row])=>row.network?.load>row.network?.capacity?[{item,cost:row.cost}]:[]);
      const item=findGenerator(targets);
      if(!item) break;
      append(item);
    }
    result=recalculate();
  }
  return {before,result,added,upgrades};
}
