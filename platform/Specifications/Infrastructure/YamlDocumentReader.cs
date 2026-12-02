using System.Text.Json;
using System.Text.Json.Nodes;
using Specifications.Application;
using YamlDotNet.Core;
using YamlDotNet.Core.Events;
using YamlDotNet.Serialization;

namespace Specifications.Infrastructure;

public sealed class YamlDocumentReader : IDocumentReader
{
    public JsonObject Read(string source)
    {
        try
        {
            if (source.TrimStart().StartsWith('{'))
                return JsonNode.Parse(source) as JsonObject ?? throw new FormatException("Корневой элемент должен быть объектом.");
            var scan = new Parser(new StringReader(source));
            var nesting = 0;
            while (scan.MoveNext())
            {
                if (scan.Current is MappingStart or SequenceStart && ++nesting > 60)
                    throw new FormatException("Слишком глубокий YAML.");
                if (scan.Current is MappingEnd or SequenceEnd) nesting--;
            }
            var yaml = new DeserializerBuilder().WithDuplicateKeyChecking()
                .WithAttemptingUnquotedStringTypeDeserialization().Build();
            var value = yaml.Deserialize<object>(source);
            var remaining = 100_000;
            return Convert(value, 0) as JsonObject ?? throw new FormatException("Корневой элемент должен быть объектом.");

            JsonNode? Convert(object? node, int depth)
            {
                if (depth > 60 || --remaining < 0) throw new FormatException("Слишком глубокий или сложный YAML.");
                if (node is IDictionary<object, object> map)
                {
                    var output = new JsonObject();
                    foreach (var (key, member) in map)
                    {
                        var name = System.Convert.ToString(key, System.Globalization.CultureInfo.InvariantCulture);
                        if (string.IsNullOrEmpty(name) || output.ContainsKey(name))
                            throw new FormatException("Некорректный или повторяющийся ключ YAML.");
                        output.Add(name, Convert(member, depth + 1));
                    }
                    return output;
                }
                if (node is IList<object> array)
                    return new JsonArray(array.Select(item => Convert(item, depth + 1)).ToArray());
                return JsonSerializer.SerializeToNode(node);
            }
        }
        catch (YamlException error)
        {
            throw new FormatException($"Ошибка YAML, строка {error.Start.Line}, столбец {error.Start.Column}.", error);
        }
        catch (JsonException error)
        {
            throw new FormatException($"Ошибка JSON, строка {error.LineNumber + 1}, позиция {error.BytePositionInLine + 1}.", error);
        }
        catch (ArgumentException error)
        {
            throw new FormatException("Документ содержит некорректные или повторяющиеся ключи.", error);
        }
    }
}
