"""Bounded aggregate dashboard snapshot projection, no account identities."""
def number(value):
    if type(value) is not int or not 0 <= value <= 10**15: raise ValueError('Invalid dashboard number')
    return value


def clean_details(value):
    if not isinstance(value,dict) or value.get('schema') != 1: raise ValueError('Invalid dashboard details')
    cache={key:number(value['cache'].get(key,0)) for key in ('known','missing','failed','waiting')}
    insights={key:number(value['insights'].get(key,0)) for key in ('located','total','mismatch','comparable','exceptions','cacheTotal')}
    def heat(source):
        if source is None: return None
        result={key:number(source.get(key,0)) for key in ('total','unlocated','excludedBundled')}
        for group in ('countries','regions'):
            rows=source.get(group,[])
            if not isinstance(rows,list) or len(rows)>1000: raise ValueError('Too many map rows')
            cleaned=[]
            for row in rows:
                if not isinstance(row.get('id'),str) or not 1<=len(row['id'])<=80 or not isinstance(row.get('label'),str) or not 1<=len(row['label'])<=200: raise ValueError('Invalid map label')
                item={'id':row['id'],'label':row['label']}
                for key in ('total','muted','allowed','attention','queued','failed','toolMuted','undatedMutes'): item[key]=number(row.get(key,0))
                if item['muted']>item['total'] or item['toolMuted']>item['muted']: raise ValueError('Invalid map totals')
                dates=row.get('muteDates',[])
                if not isinstance(dates,list) or len(dates)>100000: raise ValueError('Invalid map timeline')
                item['muteDates']=[number(at) for at in dates]
                item['percent']=100*item['muted']/item['total'] if item['total'] else 0
                cleaned.append(item)
            result[group]=cleaned
        return result
    events=value.get('events',[])
    if not isinstance(events,list) or len(events)>100000: raise ValueError('Too many date events')
    cleaned=[]
    for event in events:
        if not isinstance(event.get('label'),str) or not 1<=len(event['label'])<=200 or type(event.get('tool')) is not bool: raise ValueError('Invalid date event')
        cleaned.append({'at':number(event['at']),'label':event['label'],'tool':event['tool']})
    return {'schema':1,'cache':cache,'insights':insights,'heat':{key:heat(value.get('heat',{}).get(key)) for key in ('based','via')},'events':cleaned,'undatedAll':number(value.get('undatedAll',0)),'undatedTool':number(value.get('undatedTool',0))}
