
export type SortDirection = 1 | -1;
export type Sort = Record<string, SortDirection>;
    
export const sort = <T>(sortSpec: Sort): (docs: T[]) => T[] => {
    return  (docs: T[]): T[] => {
        const sortKeys = Object.entries(sortSpec);
        return docs.sort((a: any, b: any) => {
            for (const [key, order] of sortKeys) {
                const left = a[key];
                const right = b[key];
                const leftNullish = left === null || left === undefined;
                const rightNullish = right === null || right === undefined;
                if (leftNullish && !rightNullish) return order === 1 ? -1 : 1;
                if (!leftNullish && rightNullish) return order === 1 ? 1 : -1;
                if (leftNullish && rightNullish) continue;
                if (left < right) return order === 1 ? -1 : 1;
                if (left > right) return order === 1 ? 1 : -1;
            }
            return 0;
        });
    }
};