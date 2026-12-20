
export function evaluateSum(doc: Record<string, any>, expr: string | string[]): number {
    const resolveValue = (doc: Record<string, any>, path: string): any => {
        const parts = path.slice(1).split('.');
        let value: any = doc;
        for (const part of parts) {
            if (value == null) return undefined;
            value = value[part];
        }
        return value;
    };

    const sumArray = (arr: any[]): number => {
        return arr.reduce((acc, val) => acc + (typeof val === 'number' ? val : 0), 0);
    };

    if (typeof expr === 'string') {
        const value = resolveValue(doc, expr);
        return Array.isArray(value) ? sumArray(value) : 0;
    } else if (Array.isArray(expr)) {
        return expr.reduce((acc, path) => acc + (typeof resolveValue(doc, path) === 'number' ? resolveValue(doc, path) : 0), 0);
    }

    return 0;
}